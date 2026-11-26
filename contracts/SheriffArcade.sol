// SPDX-License-Identifier: MIT
// TESTNET-ONLY pay-to-play arcade for Sheriff Pixel on DogeOS Chikyu (chain 6281971). Test DOGE has no value.
// v4 rules (v3 + entry tiers + 1% house fee on winnings + refunds):
//  * enter(tier) with exactly that tier's fee. Tiers are owner-configured (testnet: 1 / 2 / 5 test DOGE, x1 / x2 / x5).
//    A higher tier is a faster, harder game (client difficulty) and scales the reward by the tier multiplier.
//    A wallet may hold only ONE unsigned run: enter() reverts with "pending run" until the previous run is signed off
//    (acceptReward or acknowledgeForfeit) or has expired (unfinished runs only).
//  * Completion = beating the High Noon boss (verified off-chain by the backend resolver), which posts the result with
//    submitResult(runId, orbs, timeSec, hits). The contract computes the reward itself:
//      formula = clamp(base + perOrb*orbs + timeBonus - hitPenalty*hits, base, cap)
//      gross   = min(formula * tierMultiplier / 100, run reserve)
//      houseFee = gross * houseFeeBps / 10000   (100 bps = 1% fee on winnings)
//      reward  = gross - houseFee               (what the player receives)
//  * Nothing is paid until the PLAYER signs acceptReward(runId, orbs, timeSec, hits, reward) whose arguments must equal
//    the posted terms. On acceptance the house fee is booked to feesAccrued; sweepFees() sends it to feeRecipient.
//  * Fail/quit: player signs acknowledgeForfeit(runId); the entry fee stays in the prize pool (no house fee on losses).
//    Unfinished runs auto-forfeit via expire() after runTtl. A finished (reward-pending) run never expires.
//  * refund(runId) (resolver/owner): returns the entry fee of an OPEN run (e.g. paid from a blocked region or over a cap).
// Each enter() reserves the tier's max gross payout so the pool always covers every open run.
pragma solidity ^0.8.26;
contract SheriffArcade {
    enum Status { None, Open, Finished, Completed, Forfeited, Refunded }
    struct Config { uint128 base; uint128 perOrb; uint128 maxTimeBonus; uint128 hitPenalty; uint128 cap;
        uint32 parTime; uint32 zeroTime; uint32 minTime; uint32 runTtl; uint8 maxOrbs; uint8 maxHits; uint16 houseFeeBps; }
    struct Tier { uint128 fee; uint32 multX100; bool enabled; }
    struct Run { address player; uint64 startedAt; Status status; uint8 orbs; uint8 hits; uint8 tier; uint32 timeSec;
        uint128 fee; uint128 reward; uint128 houseFee; uint128 reserve; }
    uint16 public constant MAX_HOUSE_FEE_BPS = 500; // hard ceiling 5%
    uint8 public constant MAX_TIERS = 8;
    address public owner; address public resolver; address public feeRecipient; bool public paused;
    Config public cfg; Tier[] internal _tiers;
    uint256 public nextRunId = 1; uint256 public reserved; uint256 public feesAccrued; uint256 private _lock = 1;
    uint32 public constant CLOCK_SLACK = 30;
    mapping(uint256 => Run) public runs;
    mapping(address => uint256) public activeRun; // 0 = none
    event RunStarted(uint256 indexed runId, address indexed player, uint256 fee, uint8 tier);
    event ResultPosted(uint256 indexed runId, address indexed player, uint8 orbs, uint32 timeSec, uint8 hits, uint256 reward, uint256 houseFee);
    event RunCompleted(uint256 indexed runId, address indexed player, uint8 orbs, uint32 timeSec, uint8 hits, uint256 reward, uint256 houseFee);
    event RunForfeited(uint256 indexed runId, address indexed player, uint256 fee, bool signedByPlayer);
    event RunRefunded(uint256 indexed runId, address indexed player, uint256 fee);
    event FeesSwept(address indexed to, uint256 amount);
    event ConfigChanged(Config c); event TiersChanged(uint256 count);
    event Funded(address indexed from, uint256 amount); event Paused(bool paused); event ResolverChanged(address resolver); event FeeRecipientChanged(address to);
    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }
    modifier nonReentrant() { require(_lock == 1, "reentrant"); _lock = 2; _; _lock = 1; }
    constructor(Config memory c, Tier[] memory t, address feeTo) {
        require(block.chainid == 6281971, "testnet only"); owner = msg.sender; resolver = msg.sender;
        feeRecipient = feeTo == address(0) ? msg.sender : feeTo; _config(c); _setTiers(t);
    }
    function _config(Config memory c) internal {
        require(c.cap > 0 && c.base <= c.cap && c.maxOrbs > 0 && c.parTime < c.zeroTime && c.minTime > 0, "bad config");
        require(c.runTtl >= 60 && c.runTtl <= 1 days && c.houseFeeBps <= MAX_HOUSE_FEE_BPS, "bad config");
        cfg = c; emit ConfigChanged(c);
    }
    function _setTiers(Tier[] memory t) internal {
        require(t.length > 0 && t.length <= MAX_TIERS, "bad tiers");
        delete _tiers;
        for (uint256 i = 0; i < t.length; i++) { require(t[i].fee > 0 && t[i].multX100 >= 100 && t[i].multX100 <= 10000, "bad tiers"); _tiers.push(t[i]); }
        emit TiersChanged(t.length);
    }
    receive() external payable { emit Funded(msg.sender, msg.value); }
    function fund() external payable { emit Funded(msg.sender, msg.value); }

    function tierCount() external view returns (uint256) { return _tiers.length; }
    /// fee, multiplier (x100), enabled, max gross payout (= reserve per run), max net payout after the house fee
    function tierInfo(uint8 i) public view returns (uint256 fee, uint256 multX100, bool enabled, uint256 maxGross, uint256 maxNet) {
        Tier memory t = _tiers[i]; fee = t.fee; multX100 = t.multX100; enabled = t.enabled;
        maxGross = uint256(cfg.cap) * t.multX100 / 100; maxNet = maxGross - maxGross * cfg.houseFeeBps / 10000;
    }
    /// Unscaled formula (tier x1, before fee). total = clamp(base + orbBonus + timeBonus - damagePenalty, base, cap).
    function quote(uint8 orbs, uint32 timeSec, uint8 hits) public view
        returns (uint256 total, uint256 base, uint256 orbBonus, uint256 timeBonus, uint256 damagePenalty) {
        Config memory c = cfg; base = c.base; orbBonus = uint256(c.perOrb) * orbs; damagePenalty = uint256(c.hitPenalty) * hits;
        if (timeSec <= c.parTime) timeBonus = c.maxTimeBonus;
        else if (timeSec < c.zeroTime) timeBonus = uint256(c.maxTimeBonus) * (c.zeroTime - timeSec) / (c.zeroTime - c.parTime);
        uint256 gross = base + orbBonus + timeBonus;
        total = gross > damagePenalty ? gross - damagePenalty : 0;
        if (total < base) total = base; if (total > c.cap) total = c.cap;
    }
    /// Tier-scaled payout: gross = formula * mult / 100, houseFee = gross * houseFeeBps / 10000, net = gross - houseFee.
    function quoteTier(uint8 tier, uint8 orbs, uint32 timeSec, uint8 hits) public view returns (uint256 gross, uint256 houseFee, uint256 net) {
        (uint256 total,,,,) = quote(orbs, timeSec, hits); gross = total * _tiers[tier].multX100 / 100;
        houseFee = gross * cfg.houseFeeBps / 10000; net = gross - houseFee;
    }
    function enter(uint8 tier) external payable nonReentrant returns (uint256 runId) {
        require(!paused, "paused"); require(tier < _tiers.length, "bad tier");
        Tier memory t = _tiers[tier]; require(t.enabled, "tier disabled"); require(msg.value == t.fee, "wrong fee");
        uint256 a = activeRun[msg.sender];
        if (a != 0) { Run storage o = runs[a]; // stale unfinished run may be auto-forfeited here; anything else blocks
            require(o.status == Status.Open && block.timestamp > o.startedAt + cfg.runTtl, "pending run");
            _forfeit(a, o, false); }
        uint256 reserve = uint256(cfg.cap) * t.multX100 / 100;
        require(address(this).balance >= reserved + feesAccrued + reserve, "pool low"); // balance includes msg.value
        runId = nextRunId++;
        runs[runId] = Run(msg.sender, uint64(block.timestamp), Status.Open, 0, 0, tier, 0, uint128(msg.value), 0, 0, uint128(reserve));
        activeRun[msg.sender] = runId; reserved += reserve;
        emit RunStarted(runId, msg.sender, msg.value, tier);
    }
    /// Resolver only: the run beat the boss (verified off-chain). Records the result; payout waits for the player's signature.
    function submitResult(uint256 runId, uint8 orbs, uint32 timeSec, uint8 hits) external {
        require(msg.sender == resolver || msg.sender == owner, "not resolver");
        Run storage r = runs[runId]; require(r.status != Status.None, "no run"); require(r.status == Status.Open, "settled");
        require(block.timestamp <= r.startedAt + cfg.runTtl, "expired");
        require(orbs <= cfg.maxOrbs, "bad orbs"); require(hits <= cfg.maxHits, "bad hits");
        require(timeSec >= cfg.minTime, "too fast"); require(timeSec <= block.timestamp - r.startedAt + CLOCK_SLACK, "time mismatch");
        (uint256 gross,,) = quoteTier(r.tier, orbs, timeSec, hits);
        if (gross > r.reserve) gross = r.reserve; // never pay more than this run reserved
        uint256 hf = gross * cfg.houseFeeBps / 10000;
        r.status = Status.Finished; r.orbs = orbs; r.timeSec = timeSec; r.hits = hits; r.reward = uint128(gross - hf); r.houseFee = uint128(hf);
        emit ResultPosted(runId, r.player, orbs, timeSec, hits, gross - hf, hf);
    }
    /// Player signs to accept the posted terms (amount = net reward after the house fee); only then is the reward paid.
    function acceptReward(uint256 runId, uint8 orbs, uint32 timeSec, uint8 hits, uint256 amount) external nonReentrant {
        Run storage r = runs[runId]; require(r.status == Status.Finished, "no result"); require(msg.sender == r.player, "not player");
        require(orbs == r.orbs && timeSec == r.timeSec && hits == r.hits && amount == r.reward, "terms mismatch");
        r.status = Status.Completed; reserved -= r.reserve; feesAccrued += r.houseFee; activeRun[r.player] = 0;
        require(address(this).balance >= amount + feesAccrued, "insufficient pool");
        (bool ok,) = payable(r.player).call{value: amount}(""); require(ok, "send failed");
        emit RunCompleted(runId, r.player, orbs, timeSec, hits, amount, r.houseFee);
    }
    /// Player signs after failing/quitting: confirms the entry fee is forfeited into the pool (no refund).
    function acknowledgeForfeit(uint256 runId) external {
        Run storage r = runs[runId]; require(r.status == Status.Open, "no open run"); require(msg.sender == r.player, "not player");
        _forfeit(runId, r, true);
    }
    /// Unfinished runs forfeit automatically after runTtl; anyone may call this to release the reserve.
    function expire(uint256 runId) external {
        Run storage r = runs[runId]; require(r.status == Status.Open, "no open run");
        require(block.timestamp > r.startedAt + cfg.runTtl, "not expired"); _forfeit(runId, r, false);
    }
    /// Resolver/owner: refund the entry fee of an OPEN run (compliance remedy: blocked region, cap reached, server fault).
    function refund(uint256 runId) external nonReentrant {
        require(msg.sender == resolver || msg.sender == owner, "not resolver");
        Run storage r = runs[runId]; require(r.status == Status.Open, "no open run");
        r.status = Status.Refunded; reserved -= r.reserve; if (activeRun[r.player] == runId) activeRun[r.player] = 0;
        (bool ok,) = payable(r.player).call{value: r.fee}(""); require(ok, "send failed");
        emit RunRefunded(runId, r.player, r.fee);
    }
    function _forfeit(uint256 runId, Run storage r, bool signed) internal {
        r.status = Status.Forfeited; reserved -= r.reserve; if (activeRun[r.player] == runId) activeRun[r.player] = 0;
        emit RunForfeited(runId, r.player, r.fee, signed);
    }
    /// Anyone may push the accrued house fees to feeRecipient.
    function sweepFees() external nonReentrant returns (uint256 amount) {
        amount = feesAccrued; require(amount > 0, "no fees"); feesAccrued = 0;
        (bool ok,) = payable(feeRecipient).call{value: amount}(""); require(ok, "send failed");
        emit FeesSwept(feeRecipient, amount);
    }
    function isOpen(uint256 runId) external view returns (bool) {
        Run storage r = runs[runId]; return r.status == Status.Open && block.timestamp <= r.startedAt + cfg.runTtl;
    }
    /// What blocks this wallet from entering: its unsigned run, or (0, None).
    function pendingOf(address p) external view returns (uint256 runId, Status status, uint256 reward, uint8 orbs, uint32 timeSec, uint8 hits, bool expired, uint8 tier, uint256 houseFee) {
        runId = activeRun[p]; if (runId == 0) return (0, Status.None, 0, 0, 0, 0, false, 0, 0);
        Run storage r = runs[runId];
        return (runId, r.status, r.reward, r.orbs, r.timeSec, r.hits, r.status == Status.Open && block.timestamp > r.startedAt + cfg.runTtl, r.tier, r.houseFee);
    }
    function entryFee() external view returns (uint256) { return _tiers[0].fee; }
    function maxReward() external view returns (uint256) { return cfg.cap; }
    function runTtl() external view returns (uint256) { return cfg.runTtl; }
    function houseFeeBps() external view returns (uint256) { return cfg.houseFeeBps; }
    function available() public view returns (uint256) { uint256 b = address(this).balance; uint256 lock = reserved + feesAccrued; return b > lock ? b - lock : 0; }
    // ---- owner ----
    // Changing config or tiers is safe with open runs: each run keeps its own tier + reserve, and payouts are clamped to it.
    function setConfig(Config calldata c) external onlyOwner { _config(c); }
    function setTiers(Tier[] calldata t) external onlyOwner { _setTiers(t); }
    function setResolver(address a) external onlyOwner { require(a != address(0)); resolver = a; emit ResolverChanged(a); }
    function setFeeRecipient(address a) external onlyOwner { require(a != address(0)); feeRecipient = a; emit FeeRecipientChanged(a); }
    function setPaused(bool p) external onlyOwner { paused = p; emit Paused(p); }
    function transferOwnership(address a) external onlyOwner { require(a != address(0)); owner = a; }
    function withdraw(uint256 amount) external onlyOwner nonReentrant {
        require(amount <= available(), "reserved");
        (bool ok,) = payable(owner).call{value: amount}(""); require(ok, "send failed");
    }
}
