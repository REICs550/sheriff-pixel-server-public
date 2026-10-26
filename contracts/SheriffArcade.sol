// SPDX-License-Identifier: MIT
// TESTNET-ONLY pay-to-play arcade for Sheriff Pixel on DogeOS Chikyu (chain 6281971). Test DOGE has no value.
// v3 rules:
//  * enter() with the exact fee. A wallet may hold only ONE unsigned run: enter() reverts with "pending run" until the
//    previous run is signed off (acceptReward or acknowledgeForfeit) or has expired (unfinished runs only).
//  * Completion = beating the High Noon boss duel (verified off-chain by the backend resolver), which posts the result
//    with submitResult(runId, orbs, timeSec, hits). The contract computes the reward itself:
//      reward = base + perOrb*orbs + timeBonus - hitPenalty*hits, clamped to [base, cap]
//      timeBonus = maxTimeBonus if timeSec <= parTime, decays linearly to 0 at zeroTime.
//    Sanity checks on-chain: orbs <= maxOrbs, hits <= maxHits, minTime <= timeSec <= time since enter() + slack.
//  * Nothing is paid until the PLAYER signs acceptReward(runId, orbs, timeSec, hits, amount) whose arguments must equal
//    the posted terms - the wallet shows exactly what is being accepted.
//  * Fail/quit: player signs acknowledgeForfeit(runId); fee stays in the pool. Unfinished runs auto-forfeit via expire()
//    after runTtl. A finished (reward-pending) run never expires: the reward stays claimable by the player.
// Each enter() reserves cap so the pool always covers every open run.
pragma solidity ^0.8.26;
contract SheriffArcade {
    enum Status { None, Open, Finished, Completed, Forfeited }
    struct Config { uint128 entryFee; uint128 base; uint128 perOrb; uint128 maxTimeBonus; uint128 hitPenalty; uint128 cap;
        uint32 parTime; uint32 zeroTime; uint32 minTime; uint32 runTtl; uint8 maxOrbs; uint8 maxHits; }
    struct Run { address player; uint64 startedAt; Status status; uint8 orbs; uint8 hits; uint32 timeSec; uint128 fee; uint128 reward; }
    address public owner; address public resolver; bool public paused;
    Config public cfg; uint256 public nextRunId = 1; uint256 public reserved; uint256 private _lock = 1;
    uint32 public constant CLOCK_SLACK = 30;
    mapping(uint256 => Run) public runs;
    mapping(address => uint256) public activeRun; // 0 = none
    event RunStarted(uint256 indexed runId, address indexed player, uint256 fee);
    event ResultPosted(uint256 indexed runId, address indexed player, uint8 orbs, uint32 timeSec, uint8 hits, uint256 reward);
    event RunCompleted(uint256 indexed runId, address indexed player, uint8 orbs, uint32 timeSec, uint8 hits, uint256 reward);
    event RunForfeited(uint256 indexed runId, address indexed player, uint256 fee, bool signedByPlayer);
    event ConfigChanged(Config c);
    event Funded(address indexed from, uint256 amount); event Paused(bool paused); event ResolverChanged(address resolver);
    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }
    modifier nonReentrant() { require(_lock == 1, "reentrant"); _lock = 2; _; _lock = 1; }
    constructor(Config memory c) { require(block.chainid == 6281971, "testnet only"); owner = msg.sender; resolver = msg.sender; _config(c); }
    function _config(Config memory c) internal {
        require(c.entryFee > 0 && c.cap > 0 && c.base <= c.cap && c.maxOrbs > 0 && c.parTime < c.zeroTime && c.minTime > 0, "bad config");
        require(c.runTtl >= 60 && c.runTtl <= 1 days, "bad config");
        cfg = c; emit ConfigChanged(c);
    }
    receive() external payable { emit Funded(msg.sender, msg.value); }
    function fund() external payable { emit Funded(msg.sender, msg.value); }

    /// Transparent reward breakdown (all wei). total = clamp(base + orbBonus + timeBonus - damagePenalty, base, cap).
    function quote(uint8 orbs, uint32 timeSec, uint8 hits) public view
        returns (uint256 total, uint256 base, uint256 orbBonus, uint256 timeBonus, uint256 damagePenalty) {
        Config memory c = cfg; base = c.base; orbBonus = uint256(c.perOrb) * orbs; damagePenalty = uint256(c.hitPenalty) * hits;
        if (timeSec <= c.parTime) timeBonus = c.maxTimeBonus;
        else if (timeSec < c.zeroTime) timeBonus = uint256(c.maxTimeBonus) * (c.zeroTime - timeSec) / (c.zeroTime - c.parTime);
        uint256 gross = base + orbBonus + timeBonus;
        total = gross > damagePenalty ? gross - damagePenalty : 0;
        if (total < base) total = base; if (total > c.cap) total = c.cap;
    }
    function enter() external payable nonReentrant returns (uint256 runId) {
        require(!paused, "paused"); require(msg.value == cfg.entryFee, "wrong fee");
        uint256 a = activeRun[msg.sender];
        if (a != 0) { Run storage o = runs[a]; // stale unfinished run may be auto-forfeited here; anything else blocks
            require(o.status == Status.Open && block.timestamp > o.startedAt + cfg.runTtl, "pending run");
            _forfeit(a, o, false); }
        require(address(this).balance >= reserved + cfg.cap, "pool low"); // balance includes msg.value
        runId = nextRunId++; runs[runId] = Run(msg.sender, uint64(block.timestamp), Status.Open, 0, 0, 0, uint128(msg.value), 0);
        activeRun[msg.sender] = runId; reserved += cfg.cap;
        emit RunStarted(runId, msg.sender, msg.value);
    }
    /// Resolver only: the run beat the boss (verified off-chain). Records the result; payout waits for the player's signature.
    function submitResult(uint256 runId, uint8 orbs, uint32 timeSec, uint8 hits) external {
        require(msg.sender == resolver || msg.sender == owner, "not resolver");
        Run storage r = runs[runId]; require(r.status != Status.None, "no run"); require(r.status == Status.Open, "settled");
        require(block.timestamp <= r.startedAt + cfg.runTtl, "expired");
        require(orbs <= cfg.maxOrbs, "bad orbs"); require(hits <= cfg.maxHits, "bad hits");
        require(timeSec >= cfg.minTime, "too fast"); require(timeSec <= block.timestamp - r.startedAt + CLOCK_SLACK, "time mismatch");
        (uint256 amt,,,,) = quote(orbs, timeSec, hits);
        r.status = Status.Finished; r.orbs = orbs; r.timeSec = timeSec; r.hits = hits; r.reward = uint128(amt);
        emit ResultPosted(runId, r.player, orbs, timeSec, hits, amt);
    }
    /// Player signs to accept the posted terms; only then is the reward paid. Arguments must match the posted result.
    function acceptReward(uint256 runId, uint8 orbs, uint32 timeSec, uint8 hits, uint256 amount) external nonReentrant {
        Run storage r = runs[runId]; require(r.status == Status.Finished, "no result"); require(msg.sender == r.player, "not player");
        require(orbs == r.orbs && timeSec == r.timeSec && hits == r.hits && amount == r.reward, "terms mismatch");
        r.status = Status.Completed; reserved -= cfg.cap; activeRun[r.player] = 0;
        require(address(this).balance >= amount, "insufficient pool");
        (bool ok,) = payable(r.player).call{value: amount}(""); require(ok, "send failed");
        emit RunCompleted(runId, r.player, orbs, timeSec, hits, amount);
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
    function _forfeit(uint256 runId, Run storage r, bool signed) internal {
        r.status = Status.Forfeited; reserved -= cfg.cap; if (activeRun[r.player] == runId) activeRun[r.player] = 0;
        emit RunForfeited(runId, r.player, r.fee, signed);
    }
    function isOpen(uint256 runId) external view returns (bool) {
        Run storage r = runs[runId]; return r.status == Status.Open && block.timestamp <= r.startedAt + cfg.runTtl;
    }
    /// What blocks this wallet from entering: (runId, status) of its unsigned run, or (0, None).
    function pendingOf(address p) external view returns (uint256 runId, Status status, uint256 reward, uint8 orbs, uint32 timeSec, uint8 hits, bool expired) {
        runId = activeRun[p]; if (runId == 0) return (0, Status.None, 0, 0, 0, 0, false);
        Run storage r = runs[runId]; return (runId, r.status, r.reward, r.orbs, r.timeSec, r.hits, r.status == Status.Open && block.timestamp > r.startedAt + cfg.runTtl);
    }
    function entryFee() external view returns (uint256) { return cfg.entryFee; }
    function maxReward() external view returns (uint256) { return cfg.cap; }
    function runTtl() external view returns (uint256) { return cfg.runTtl; }
    function available() public view returns (uint256) { uint256 b = address(this).balance; return b > reserved ? b - reserved : 0; }
    // ---- owner ----
    function setConfig(Config calldata c) external onlyOwner { require(reserved == 0 || c.cap == cfg.cap, "open runs: keep cap"); _config(c); }
    function setResolver(address a) external onlyOwner { require(a != address(0)); resolver = a; emit ResolverChanged(a); }
    function setPaused(bool p) external onlyOwner { paused = p; emit Paused(p); }
    function transferOwnership(address a) external onlyOwner { require(a != address(0)); owner = a; }
    function withdraw(uint256 amount) external onlyOwner nonReentrant {
        require(amount <= available(), "reserved");
        (bool ok,) = payable(owner).call{value: amount}(""); require(ok, "send failed");
    }
}
