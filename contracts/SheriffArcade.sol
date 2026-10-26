// SPDX-License-Identifier: MIT
// TESTNET-ONLY pay-to-play arcade for Sheriff Pixel on DogeOS Chikyu (chain 6281971). Test DOGE has no value.
// v2 rules: player enter() with the exact fee -> RunStarted(runId, player).
//  * Reward ONLY for finishing the whole level: backend resolver verifies the run off-chain and calls
//    complete(runId, balls) -> pays min(baseReward + perBall * balls, maxReward) to the run's player.
//  * Quit / die / fail: the entry fee is forfeited into the pool. The player confirms this on-chain with
//    acknowledgeForfeit(runId) (signed from their own wallet). Unsigned runs forfeit automatically after runTtl
//    (anyone may call expire(runId) to release the reserve; nothing is ever refunded).
// Each enter() reserves maxReward so the pool always covers every open run.
pragma solidity ^0.8.26;
contract SheriffArcade {
    enum Status { None, Open, Completed, Forfeited }
    struct Run { address player; uint64 startedAt; Status status; uint8 balls; uint128 fee; }
    address public owner; address public resolver; bool public paused;
    uint256 public entryFee; uint256 public baseReward; uint256 public perBall; uint8 public maxBalls; uint256 public maxReward;
    uint256 public runTtl; uint256 public nextRunId = 1; uint256 public reserved; uint256 private _lock = 1;
    mapping(uint256 => Run) public runs;
    event RunStarted(uint256 indexed runId, address indexed player, uint256 fee);
    event RunCompleted(uint256 indexed runId, address indexed player, uint8 balls, uint256 reward);
    event RunForfeited(uint256 indexed runId, address indexed player, uint256 fee, bool signedByPlayer);
    event ConfigChanged(uint256 entryFee, uint256 baseReward, uint256 perBall, uint8 maxBalls, uint256 maxReward, uint256 runTtl);
    event Funded(address indexed from, uint256 amount); event Paused(bool paused); event ResolverChanged(address resolver);
    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }
    modifier nonReentrant() { require(_lock == 1, "reentrant"); _lock = 2; _; _lock = 1; }
    constructor(uint256 fee, uint256 base, uint256 ball, uint8 balls, uint256 cap, uint256 ttl) {
        require(block.chainid == 6281971, "testnet only");
        owner = msg.sender; resolver = msg.sender; _config(fee, base, ball, balls, cap, ttl);
    }
    function _config(uint256 fee, uint256 base, uint256 ball, uint8 balls, uint256 cap, uint256 ttl) internal {
        require(fee > 0 && fee < type(uint128).max && cap > 0 && balls > 0 && ttl >= 60 && ttl <= 1 days, "bad config");
        require(base <= cap, "bad config");
        entryFee = fee; baseReward = base; perBall = ball; maxBalls = balls; maxReward = cap; runTtl = ttl;
        emit ConfigChanged(fee, base, ball, balls, cap, ttl);
    }
    receive() external payable { emit Funded(msg.sender, msg.value); }
    function fund() external payable { emit Funded(msg.sender, msg.value); }

    function rewardFor(uint8 balls) public view returns (uint256 r) {
        r = baseReward + uint256(balls) * perBall; if (r > maxReward) r = maxReward;
    }
    function enter() external payable nonReentrant returns (uint256 runId) {
        require(!paused, "paused"); require(msg.value == entryFee, "wrong fee");
        require(address(this).balance >= reserved + maxReward, "pool low"); // balance includes msg.value
        runId = nextRunId++; runs[runId] = Run(msg.sender, uint64(block.timestamp), Status.Open, 0, uint128(msg.value));
        reserved += maxReward;
        emit RunStarted(runId, msg.sender, msg.value);
    }
    /// Resolver only, and only for a run that reached the finish line (verified off-chain). Pays the player.
    function complete(uint256 runId, uint8 balls) external nonReentrant {
        require(msg.sender == resolver || msg.sender == owner, "not resolver"); // pause blocks new entries only
        require(balls <= maxBalls, "bad balls");
        Run storage r = runs[runId]; require(r.status != Status.None, "no run"); require(r.status == Status.Open, "settled");
        require(block.timestamp <= r.startedAt + runTtl, "expired");
        uint256 amt = rewardFor(balls);
        r.status = Status.Completed; r.balls = balls; reserved -= maxReward;    // effects
        require(address(this).balance >= amt, "insufficient pool");
        (bool ok,) = payable(r.player).call{value: amt}(""); require(ok, "send failed"); // interaction
        emit RunCompleted(runId, r.player, balls, amt);
    }
    /// Player signs this after failing/quitting: confirms the entry fee is forfeited into the pool (no refund).
    function acknowledgeForfeit(uint256 runId) external {
        Run storage r = runs[runId]; require(r.status == Status.Open, "no open run"); require(msg.sender == r.player, "not player");
        r.status = Status.Forfeited; reserved -= maxReward; emit RunForfeited(runId, r.player, r.fee, true);
    }
    /// Unsigned runs forfeit automatically once runTtl has passed; anyone may call this to release the reserve.
    function expire(uint256 runId) external {
        Run storage r = runs[runId]; require(r.status == Status.Open, "no open run");
        require(block.timestamp > r.startedAt + runTtl, "not expired");
        r.status = Status.Forfeited; reserved -= maxReward; emit RunForfeited(runId, r.player, r.fee, false);
    }
    function isOpen(uint256 runId) external view returns (bool) {
        Run storage r = runs[runId]; return r.status == Status.Open && block.timestamp <= r.startedAt + runTtl;
    }
    function available() public view returns (uint256) { uint256 b = address(this).balance; return b > reserved ? b - reserved : 0; }
    // ---- owner ----
    function setConfig(uint256 fee, uint256 base, uint256 ball, uint8 balls, uint256 cap, uint256 ttl) external onlyOwner {
        require(reserved == 0 || cap == maxReward, "open runs: keep cap"); _config(fee, base, ball, balls, cap, ttl);
    }
    function setResolver(address a) external onlyOwner { require(a != address(0)); resolver = a; emit ResolverChanged(a); }
    function setPaused(bool p) external onlyOwner { paused = p; emit Paused(p); }
    function transferOwnership(address a) external onlyOwner { require(a != address(0)); owner = a; }
    function withdraw(uint256 amount) external onlyOwner nonReentrant {
        require(amount <= available(), "reserved");
        (bool ok,) = payable(owner).call{value: amount}(""); require(ok, "send failed");
    }
}
