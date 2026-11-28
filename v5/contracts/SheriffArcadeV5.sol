// SPDX-License-Identifier: MIT
// SheriffArcade v5 — DRAFT, LOCAL TESTS ONLY (not deployed anywhere). Pay-to-play arcade for Sheriff Pixel on DogeOS.
// Changes vs v4 (each one closes an audit finding):
//  * Split roles: owner (two-step transfer; meant to be a hardware wallet or multisig), resolver (posts results), voucherSigner
//    (signs entry vouchers), pauseGuardian (can only pause), feeRecipient (receives house fees).
//  * pause blocks enter AND every resolve (submitResult / submitLoss / expire) AND payouts of posted results (accept / settle).
//    Exits that only return a player's own entry fee (refund paths, forfeit, withdrawOwed) always work.
//  * On-chain daily ceiling on rewards the resolver can commit (UTC day): bounds the damage of a leaked resolver key.
//  * Every run snapshots its tier (fee, multiplier) and the config version at entry; later config/tier changes never touch it.
//  * settle(runId): anyone may pay out a posted result the player never accepted after settleDelay (push, with a pull-payment
//    fallback to owed[player] if the transfer fails). Pull payments also back acceptReward and all refunds.
//  * refundUnresolved(runId): if the operator never resolved an open run (no result, no loss) within runTtl + refundGrace, the
//    player gets the entry fee back. A stale open run is auto-forfeited (or refunded, past the grace) when the player re-enters.
//  * enter() requires an EIP-712 voucher signed by voucherSigner: player, tier, eligibility+age flags, region, expiry, nonce.
//  * Timelock (schedule -> wait -> execute) on config, tiers, daily cap, withdraw and the delay itself. Two-step ownership.
//  * Config/tier/cap bounds; chain id set at deploy (no hardcoded 6281971); no SELFDESTRUCT, no PREVRANDAO, only ecrecover.
// Reward math is unchanged from v4: formula = clamp(base + perOrb*orbs + timeBonus - hitPenalty*hits, base, cap);
// gross = formula * multX100 / 100 (<= run reserve); houseFee = gross * houseFeeBps / 10000; reward = gross - houseFee.
pragma solidity ^0.8.26;

contract SheriffArcadeV5 {
    enum Status { None, Open, Finished, Completed, Forfeited, Refunded }
    struct Config { uint128 base; uint128 perOrb; uint128 maxTimeBonus; uint128 hitPenalty; uint128 cap;
        uint32 parTime; uint32 zeroTime; uint32 minTime; uint32 runTtl; uint8 maxOrbs; uint8 maxHits; uint16 houseFeeBps;
        uint32 settleDelay; uint32 refundGrace; }
    struct Tier { uint96 fee; uint16 multX100; bool enabled; }
    // 3 storage slots per run (v4 used 4)
    struct Run { address player; uint64 startedAt; Status status; uint8 orbs; uint8 hits; uint8 tier;   // slot 1
        uint96 fee; uint96 reserve; uint32 timeSec; uint16 cfgVer; uint16 multX100;                     // slot 2
        uint96 reward; uint96 houseFee; uint48 resolvedAt; }                                            // slot 3

    // ---- bounds ----
    uint16 public constant MAX_HOUSE_FEE_BPS = 500;          // 5%
    uint8  public constant MAX_TIERS = 8;
    uint128 public constant MAX_CAP = 1000 ether;            // max unscaled reward
    uint96 public constant MAX_TIER_FEE = 1000 ether;
    uint256 public constant MAX_DAILY_CAP = 1_000_000 ether;
    uint32 public constant MIN_DELAY = 60; uint32 public constant MAX_DELAY = 30 days;   // timelock delay bounds (mainnet: use >= 1 day)
    uint32 public constant CLOCK_SLACK = 30;
    uint32 public constant PAUSE_HOLD_MAX = 30 days;         // a paused contract can hold a posted result at most this long past settleDelay
    uint64 public constant MAX_VOUCHER_TTL = 1 hours;
    uint8 public constant FLAG_ELIGIBLE = 1; uint8 public constant FLAG_AGE_OK = 2;

    // ---- roles ----
    address public owner; address public pendingOwner;
    address public resolver; address public voucherSigner; address public pauseGuardian; address public feeRecipient;
    bool public paused;

    // ---- state ----
    uint256 public immutable expectedChainId;
    bytes32 private immutable _domainSeparator;
    mapping(uint16 => Config) internal _configs; uint16 public cfgVersion;
    Tier[] internal _tiers;
    uint256 public nextRunId = 1; uint256 public reserved; uint256 public feesAccrued; uint256 public totalOwed;
    uint256 public dailyCap; mapping(uint256 => uint256) public committedOnDay;   // day = block.timestamp / 1 days
    mapping(uint256 => Run) internal runs;
    mapping(address => uint256) public activeRun;
    mapping(address => uint64) public voucherNonce;
    mapping(address => uint256) public owed;
    mapping(bytes8 => bool) public blockedRegion;
    uint32 public timelockDelay; mapping(bytes32 => uint256) public scheduledAt;   // op hash -> earliest execution time
    uint256 private _lock = 1;

    bytes32 public constant ENTRY_TYPEHASH = keccak256("Entry(address player,uint8 tier,uint8 flags,bytes8 region,uint64 expiry,uint64 nonce)");

    event RunStarted(uint256 indexed runId, address indexed player, uint256 fee, uint8 tier, uint16 cfgVer, bytes8 region);
    event ResultPosted(uint256 indexed runId, address indexed player, uint8 orbs, uint32 timeSec, uint8 hits, uint256 reward, uint256 houseFee);
    event RunCompleted(uint256 indexed runId, address indexed player, uint8 orbs, uint32 timeSec, uint8 hits, uint256 reward, uint256 houseFee, bool settledByThirdParty);
    event RunForfeited(uint256 indexed runId, address indexed player, uint256 fee, uint8 how); // 0 player signed, 1 resolver loss, 2 expired, 3 re-enter
    event RunRefunded(uint256 indexed runId, address indexed player, uint256 fee, uint8 why);   // 0 operator, 1 unresolved, 2 voided result, 3 re-enter past grace
    event Owed(address indexed to, uint256 amount); event OwedWithdrawn(address indexed to, uint256 amount);
    event FeesSwept(address indexed to, uint256 amount); event Funded(address indexed from, uint256 amount);
    event ConfigChanged(uint16 version); event TiersChanged(uint256 count); event DailyCapChanged(uint256 cap);
    event RoleChanged(bytes32 indexed role, address account); event Paused(bool paused, address by);
    event OwnershipTransferStarted(address indexed to); event OwnershipTransferred(address indexed from, address indexed to);
    event OpScheduled(bytes32 indexed id, bytes data, uint256 eta); event OpCancelled(bytes32 indexed id); event OpExecuted(bytes32 indexed id);
    event RegionBlocked(bytes8 region, bool blocked); event Withdrawn(address indexed to, uint256 amount);

    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }
    modifier onlyResolver() { require(msg.sender == resolver, "not resolver"); _; }
    modifier onlySelf() { require(msg.sender == address(this), "timelocked"); _; }
    modifier notPaused() { require(!paused, "paused"); _; }
    modifier nonReentrant() { require(_lock == 1, "reentrant"); _lock = 2; _; _lock = 1; }

    struct Roles { address resolver; address voucherSigner; address pauseGuardian; address feeRecipient; }
    constructor(uint256 chainId_, Config memory c, Tier[] memory t, Roles memory r, uint256 dailyCap_, uint32 delay_) {
        require(chainId_ != 0 && block.chainid == chainId_, "wrong chain");
        expectedChainId = chainId_; owner = msg.sender;
        _setRoles(r); _config(c); _setTiers(t); _setDailyCap(dailyCap_); _setDelay(delay_);
        _domainSeparator = keccak256(abi.encode(keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
            keccak256("SheriffArcade"), keccak256("5"), chainId_, address(this)));
    }
    receive() external payable { emit Funded(msg.sender, msg.value); }
    function fund() external payable { emit Funded(msg.sender, msg.value); }

    // ================= views =================
    function domainSeparator() public view returns (bytes32) { require(block.chainid == expectedChainId, "wrong chain"); return _domainSeparator; }
    function getRun(uint256 runId) external view returns (Run memory) { return runs[runId]; }
    function cfg() external view returns (Config memory) { return _configs[cfgVersion]; }
    function configAt(uint16 v) external view returns (Config memory) { return _configs[v]; }
    function tierCount() external view returns (uint256) { return _tiers.length; }
    function tierInfo(uint8 i) public view returns (uint256 fee, uint256 multX100, bool enabled, uint256 maxGross, uint256 maxNet, uint256 minNet) {
        Tier memory t = _tiers[i]; Config storage c = _configs[cfgVersion]; fee = t.fee; multX100 = t.multX100; enabled = t.enabled;
        maxGross = uint256(c.cap) * t.multX100 / 100; maxNet = maxGross - maxGross * c.houseFeeBps / 10000;
        uint256 minGross = uint256(c.base) * t.multX100 / 100; minNet = minGross - minGross * c.houseFeeBps / 10000;
    }
    function _formula(Config storage c, uint8 orbs, uint32 timeSec, uint8 hits) internal view returns (uint256 total) {
        uint256 tb; if (timeSec <= c.parTime) tb = c.maxTimeBonus;
        else if (timeSec < c.zeroTime) tb = uint256(c.maxTimeBonus) * (c.zeroTime - timeSec) / (c.zeroTime - c.parTime);
        uint256 g = uint256(c.base) + uint256(c.perOrb) * orbs + tb; uint256 pen = uint256(c.hitPenalty) * hits;
        total = g > pen ? g - pen : 0; if (total < c.base) total = c.base; if (total > c.cap) total = c.cap;
    }
    /// Current-config quote (what a NEW run at this tier would earn): gross, houseFee, net.
    function quoteTier(uint8 tier, uint8 orbs, uint32 timeSec, uint8 hits) external view returns (uint256 gross, uint256 houseFee, uint256 net) {
        Config storage c = _configs[cfgVersion]; gross = _formula(c, orbs, timeSec, hits) * _tiers[tier].multX100 / 100;
        houseFee = gross * c.houseFeeBps / 10000; net = gross - houseFee;
    }
    /// Quote for an existing run, using the tier + config it was entered under.
    function quoteRun(uint256 runId, uint8 orbs, uint32 timeSec, uint8 hits) public view returns (uint256 gross, uint256 houseFee, uint256 net) {
        Run storage r = runs[runId]; require(r.status != Status.None, "no run"); Config storage c = _configs[r.cfgVer];
        gross = _formula(c, orbs, timeSec, hits) * r.multX100 / 100; if (gross > r.reserve) gross = r.reserve;
        houseFee = gross * c.houseFeeBps / 10000; net = gross - houseFee;
    }
    function available() public view returns (uint256) { uint256 b = address(this).balance; uint256 l = reserved + feesAccrued + totalOwed; return b > l ? b - l : 0; }
    function today() public view returns (uint256) { return block.timestamp / 1 days; }
    function dailyLeft() external view returns (uint256) { uint256 u = committedOnDay[today()]; return u >= dailyCap ? 0 : dailyCap - u; }
    function entryDigest(address player, uint8 tier, uint8 flags, bytes8 region, uint64 expiry, uint64 nonce) public view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(), keccak256(abi.encode(ENTRY_TYPEHASH, player, tier, flags, region, expiry, nonce))));
    }
    function pendingOf(address p) external view returns (uint256 runId, Status status, uint256 reward, uint8 tier, bool stale, bool settleable, bool refundable) {
        runId = activeRun[p]; if (runId == 0) return (0, Status.None, 0, 0, false, false, false);
        Run storage r = runs[runId]; Config storage c = _configs[r.cfgVer]; status = r.status; reward = r.reward; tier = r.tier;
        stale = r.status == Status.Open && block.timestamp > r.startedAt + c.runTtl;
        settleable = r.status == Status.Finished && block.timestamp >= uint256(r.resolvedAt) + c.settleDelay;
        refundable = r.status == Status.Open && block.timestamp > uint256(r.startedAt) + c.runTtl + c.refundGrace;
    }

    // ================= player =================
    function enter(uint8 tier, uint8 flags, bytes8 region, uint64 expiry, bytes calldata sig) external payable notPaused nonReentrant returns (uint256 runId) {
        require(tier < _tiers.length, "bad tier"); Tier memory t = _tiers[tier]; require(t.enabled, "tier disabled"); require(msg.value == t.fee, "wrong fee");
        _useVoucher(tier, flags, region, expiry, sig);
        _closeStale(activeRun[msg.sender]);
        runId = _open(tier, t);
        emit RunStarted(runId, msg.sender, msg.value, tier, cfgVersion, region);
    }
    function _useVoucher(uint8 tier, uint8 flags, bytes8 region, uint64 expiry, bytes calldata sig) internal {
        require(block.timestamp <= expiry && expiry <= block.timestamp + MAX_VOUCHER_TTL, "voucher expired");
        require(flags & (FLAG_ELIGIBLE | FLAG_AGE_OK) == (FLAG_ELIGIBLE | FLAG_AGE_OK), "not eligible");
        require(!blockedRegion[region], "region blocked");
        uint64 nonce = voucherNonce[msg.sender];
        require(_recover(entryDigest(msg.sender, tier, flags, region, expiry, nonce), sig) == voucherSigner, "bad voucher");
        voucherNonce[msg.sender] = nonce + 1;
    }
    /// One unsigned run per wallet. A stale open run (past runTtl) is auto-forfeited on re-enter, or refunded if past refundGrace too.
    function _closeStale(uint256 a) internal {
        if (a == 0) return; Run storage o = runs[a]; Config storage oc = _configs[o.cfgVer];
        require(o.status == Status.Open && block.timestamp > o.startedAt + oc.runTtl, "pending run");
        if (block.timestamp > uint256(o.startedAt) + oc.runTtl + oc.refundGrace) _refund(a, o, 3); else _forfeit(a, o, 3);
    }
    function _open(uint8 tier, Tier memory t) internal returns (uint256 runId) {
        Config storage c = _configs[cfgVersion];
        uint256 maxGross = uint256(c.cap) * t.multX100 / 100; uint256 reserve = maxGross > t.fee ? maxGross : t.fee; // covers a win AND a refund
        require(address(this).balance >= reserved + feesAccrued + totalOwed + reserve, "pool low"); // balance includes msg.value
        runId = nextRunId++;
        Run storage r = runs[runId];
        r.player = msg.sender; r.startedAt = uint64(block.timestamp); r.status = Status.Open; r.tier = tier;
        r.fee = t.fee; r.reserve = uint96(reserve); r.cfgVer = cfgVersion; r.multX100 = t.multX100;
        activeRun[msg.sender] = runId; reserved += reserve;
    }
    function acceptReward(uint256 runId, uint8 orbs, uint32 timeSec, uint8 hits, uint256 amount) external notPaused nonReentrant {
        Run storage r = runs[runId]; require(r.status == Status.Finished, "no result"); require(msg.sender == r.player, "not player");
        require(orbs == r.orbs && timeSec == r.timeSec && hits == r.hits && amount == r.reward, "terms mismatch");
        _complete(runId, r, false);
    }
    function acknowledgeForfeit(uint256 runId) external {
        Run storage r = runs[runId]; require(r.status == Status.Open, "no open run"); require(msg.sender == r.player, "not player"); _forfeit(runId, r, 0);
    }
    /// Anyone: pay a posted result the player never accepted, settleDelay after it was posted. Blocked while paused, except
    /// that a pause can hold a result at most PAUSE_HOLD_MAX beyond settleDelay (so winnings can't be frozen forever).
    function settle(uint256 runId) external nonReentrant {
        Run storage r = runs[runId]; require(r.status == Status.Finished, "no result"); Config storage c = _configs[r.cfgVer];
        uint256 due = uint256(r.resolvedAt) + c.settleDelay; require(block.timestamp >= due, "too early");
        require(!paused || block.timestamp >= due + PAUSE_HOLD_MAX, "paused");
        _complete(runId, r, msg.sender != r.player);
    }
    /// Anyone: the operator never resolved this open run within runTtl + refundGrace -> the entry fee goes back to the player.
    function refundUnresolved(uint256 runId) external nonReentrant {
        Run storage r = runs[runId]; require(r.status == Status.Open, "no open run"); Config storage c = _configs[r.cfgVer];
        require(block.timestamp > uint256(r.startedAt) + c.runTtl + c.refundGrace, "not yet"); _refund(runId, r, 1);
    }
    /// Pull-payment fallback: collect anything a push transfer could not deliver.
    function withdrawOwed() external nonReentrant {
        uint256 a = owed[msg.sender]; require(a > 0, "nothing owed"); owed[msg.sender] = 0; totalOwed -= a;
        (bool ok,) = payable(msg.sender).call{value: a}(""); require(ok, "send failed"); emit OwedWithdrawn(msg.sender, a);
    }

    // ================= resolver =================
    function submitResult(uint256 runId, uint8 orbs, uint32 timeSec, uint8 hits) external onlyResolver notPaused {
        Run storage r = runs[runId]; require(r.status == Status.Open, r.status == Status.None ? "no run" : "settled");
        Config storage c = _configs[r.cfgVer];
        require(block.timestamp <= r.startedAt + c.runTtl, "expired");
        require(orbs <= c.maxOrbs, "bad orbs"); require(hits <= c.maxHits, "bad hits");
        require(timeSec >= c.minTime, "too fast"); require(timeSec <= block.timestamp - r.startedAt + CLOCK_SLACK, "time mismatch");
        (uint256 gross, uint256 hf, uint256 net) = quoteRun(runId, orbs, timeSec, hits);
        uint256 d = today(); uint256 used = committedOnDay[d] + gross; require(used <= dailyCap, "daily cap"); committedOnDay[d] = used;
        r.status = Status.Finished; r.orbs = orbs; r.timeSec = timeSec; r.hits = hits;
        r.reward = uint96(net); r.houseFee = uint96(hf); r.resolvedAt = uint48(block.timestamp);
        emit ResultPosted(runId, r.player, orbs, timeSec, hits, net, hf);
    }
    /// The run did not beat the boss: entry fee stays in the pool (same as the player signing the forfeit).
    function submitLoss(uint256 runId) external onlyResolver notPaused {
        Run storage r = runs[runId]; require(r.status == Status.Open, "no open run"); _forfeit(runId, r, 1);
    }
    /// After runTtl an unfinished run counts as lost; resolver closes it (the player may instead get a refund after refundGrace).
    function expire(uint256 runId) external onlyResolver notPaused {
        Run storage r = runs[runId]; require(r.status == Status.Open, "no open run");
        require(block.timestamp > r.startedAt + _configs[r.cfgVer].runTtl, "not expired"); _forfeit(runId, r, 2);
    }
    /// Operator remedy (blocked region, cap reached, server fault): return the entry fee of an OPEN run. Works while paused.
    function refund(uint256 runId) external nonReentrant {
        require(msg.sender == resolver || msg.sender == owner, "not resolver");
        Run storage r = runs[runId]; require(r.status == Status.Open, "no open run"); _refund(runId, r, 0);
    }

    // ================= guardian / owner (immediate) =================
    function pause() external { require(msg.sender == pauseGuardian || msg.sender == owner, "not guardian"); paused = true; emit Paused(true, msg.sender); }
    function unpause() external onlyOwner { paused = false; emit Paused(false, msg.sender); }
    /// While paused, the owner may void a posted (unpaid) result it believes is fraudulent: the player gets the entry fee back.
    function voidResult(uint256 runId) external onlyOwner nonReentrant {
        require(paused, "pause first"); Run storage r = runs[runId]; require(r.status == Status.Finished, "no result"); _refund(runId, r, 2);
    }
    function setRoles(Roles calldata r) external onlyOwner { _setRoles(r); }   // immediate: rotating a leaked key must not wait
    function setRegionBlocked(bytes8 region, bool b) external onlyOwner { blockedRegion[region] = b; emit RegionBlocked(region, b); }
    function lowerDailyCap(uint256 cap_) external onlyOwner { require(cap_ < dailyCap, "use timelock to raise"); _setDailyCap(cap_); }
    function sweepFees() external nonReentrant returns (uint256 amount) {
        amount = feesAccrued; require(amount > 0, "no fees"); feesAccrued = 0; _pay(feeRecipient, amount);
        emit FeesSwept(feeRecipient, amount);
    }
    function transferOwnership(address to) external onlyOwner { pendingOwner = to; emit OwnershipTransferStarted(to); }
    function acceptOwnership() external { require(msg.sender == pendingOwner && msg.sender != address(0), "not pending owner");
        emit OwnershipTransferred(owner, msg.sender); owner = msg.sender; pendingOwner = address(0); }

    // ================= timelock =================
    function opId(bytes calldata data) public pure returns (bytes32) { return keccak256(data); }
    function schedule(bytes calldata data) external onlyOwner returns (bytes32 id) {
        id = keccak256(data); require(scheduledAt[id] == 0, "already scheduled");
        uint256 eta = block.timestamp + timelockDelay; scheduledAt[id] = eta; emit OpScheduled(id, data, eta);
    }
    function cancel(bytes32 id) external onlyOwner { require(scheduledAt[id] != 0, "not scheduled"); delete scheduledAt[id]; emit OpCancelled(id); }
    function execute(bytes calldata data) external onlyOwner nonReentrant {
        bytes32 id = keccak256(data); uint256 eta = scheduledAt[id]; require(eta != 0, "not scheduled"); require(block.timestamp >= eta, "timelock");
        delete scheduledAt[id]; // the lock stays held during the self-call, so withdraw's recipient cannot re-enter any guarded function
        (bool ok, bytes memory ret) = address(this).call(data);
        if (!ok) { assembly { revert(add(ret, 32), mload(ret)) } }
        emit OpExecuted(id);
    }
    // timelocked targets (only callable through execute)
    function setConfig(Config calldata c) external onlySelf { _config(c); }
    function setTiers(Tier[] calldata t) external onlySelf { _setTiers(t); }
    function setDailyCap(uint256 cap_) external onlySelf { _setDailyCap(cap_); }
    function setTimelockDelay(uint32 d) external onlySelf { _setDelay(d); }
    function withdraw(address to, uint256 amount) external onlySelf {
        require(to != address(0), "zero"); require(amount <= available(), "reserved");
        (bool ok,) = payable(to).call{value: amount}(""); require(ok, "send failed"); emit Withdrawn(to, amount);
    }

    // ================= internal =================
    function _complete(uint256 runId, Run storage r, bool thirdParty) internal {
        r.status = Status.Completed; reserved -= r.reserve; feesAccrued += r.houseFee;
        if (activeRun[r.player] == runId) activeRun[r.player] = 0;
        _pay(r.player, r.reward);
        emit RunCompleted(runId, r.player, r.orbs, r.timeSec, r.hits, r.reward, r.houseFee, thirdParty);
    }
    function _forfeit(uint256 runId, Run storage r, uint8 how) internal {
        r.status = Status.Forfeited; reserved -= r.reserve; if (activeRun[r.player] == runId) activeRun[r.player] = 0;
        emit RunForfeited(runId, r.player, r.fee, how);
    }
    function _refund(uint256 runId, Run storage r, uint8 why) internal {
        r.status = Status.Refunded; reserved -= r.reserve; if (activeRun[r.player] == runId) activeRun[r.player] = 0;
        _pay(r.player, r.fee); emit RunRefunded(runId, r.player, r.fee, why);
    }
    /// Push with a gas stipend; if the receiver rejects it, book it to owed[] (pull payment) instead of reverting.
    function _pay(address to, uint256 amount) internal {
        if (amount == 0) return;
        (bool ok,) = payable(to).call{value: amount, gas: 30000}("");
        if (!ok) { owed[to] += amount; totalOwed += amount; emit Owed(to, amount); }
    }
    function _recover(bytes32 digest, bytes calldata sig) internal pure returns (address) {
        require(sig.length == 65, "bad sig"); bytes32 r; bytes32 s; uint8 v;
        assembly { r := calldataload(sig.offset) s := calldataload(add(sig.offset, 32)) v := byte(0, calldataload(add(sig.offset, 64))) }
        require(uint256(s) <= 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0, "bad sig"); require(v == 27 || v == 28, "bad sig");
        address a = ecrecover(digest, v, r, s); require(a != address(0), "bad sig"); return a;
    }
    function _setRoles(Roles memory r) internal {
        require(r.resolver != address(0) && r.voucherSigner != address(0) && r.pauseGuardian != address(0) && r.feeRecipient != address(0), "zero role");
        resolver = r.resolver; voucherSigner = r.voucherSigner; pauseGuardian = r.pauseGuardian; feeRecipient = r.feeRecipient;
        emit RoleChanged("resolver", r.resolver); emit RoleChanged("voucherSigner", r.voucherSigner);
        emit RoleChanged("pauseGuardian", r.pauseGuardian); emit RoleChanged("feeRecipient", r.feeRecipient);
    }
    function _config(Config memory c) internal {
        require(c.cap > 0 && c.cap <= MAX_CAP && c.base <= c.cap, "bad config: cap");
        require(c.maxOrbs > 0 && c.maxOrbs <= 100 && c.maxHits <= 10, "bad config: limits");
        require(c.minTime >= 10 && c.parTime < c.zeroTime && c.zeroTime <= 3600, "bad config: times");
        require(c.runTtl >= c.minTime + 60 && c.runTtl <= 1 days, "bad config: ttl");
        require(c.houseFeeBps <= MAX_HOUSE_FEE_BPS, "bad config: fee");
        require(c.settleDelay >= 1 hours && c.settleDelay <= 30 days && c.refundGrace >= 1 hours && c.refundGrace <= 30 days, "bad config: delays");
        require(uint256(c.perOrb) * c.maxOrbs <= MAX_CAP && c.maxTimeBonus <= MAX_CAP && c.hitPenalty <= MAX_CAP, "bad config: terms");
        uint16 v = cfgVersion + 1; _configs[v] = c; cfgVersion = v; emit ConfigChanged(v);
    }
    function _setTiers(Tier[] memory t) internal {
        require(t.length > 0 && t.length <= MAX_TIERS, "bad tiers"); delete _tiers;
        for (uint256 i = 0; i < t.length; i++) { require(t[i].fee > 0 && t[i].fee <= MAX_TIER_FEE && t[i].multX100 >= 100 && t[i].multX100 <= 10000, "bad tiers"); _tiers.push(t[i]); }
        emit TiersChanged(t.length);
    }
    function _setDailyCap(uint256 cap_) internal { require(cap_ > 0 && cap_ <= MAX_DAILY_CAP, "bad cap"); dailyCap = cap_; emit DailyCapChanged(cap_); }
    function _setDelay(uint32 d) internal { require(d >= MIN_DELAY && d <= MAX_DELAY, "bad delay"); timelockDelay = d; }
}
