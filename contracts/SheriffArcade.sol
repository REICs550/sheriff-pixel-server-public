// SPDX-License-Identifier: MIT
// TESTNET-ONLY pay-to-play arcade for Sheriff Pixel on DogeOS Chikyu (chain 6281971). Test DOGE has no value.
// Flow: player enter() with exact fee -> RunStarted(runId, player). Backend resolver verifies the play off-chain and
// calls complete(runId, stars) -> reward paid straight to the run's player. Each enter() reserves maxReward so the
// pool can always cover open runs; expired runs release their reserve via expire().
pragma solidity ^0.8.26;
contract SheriffArcade {
    struct Run { address player; uint64 startedAt; bool settled; }
    address public owner; address public resolver; bool public paused;
    uint256 public entryFee; uint256 public completionReward; uint256 public perStarBonus; uint256 public maxReward;
    uint256 public runTtl; uint256 public nextRunId = 1; uint256 public reserved; uint256 private _lock = 1;
    mapping(uint256 => Run) public runs;
    event RunStarted(uint256 indexed runId, address indexed player, uint256 fee);
    event RunCompleted(uint256 indexed runId, address indexed player, uint8 stars, uint256 reward);
    event RunExpired(uint256 indexed runId, address indexed player);
    event ConfigChanged(uint256 entryFee, uint256 completionReward, uint256 perStarBonus, uint256 maxReward, uint256 runTtl);
    event Funded(address indexed from, uint256 amount); event Paused(bool paused); event ResolverChanged(address resolver);
    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }
    modifier nonReentrant() { require(_lock == 1, "reentrant"); _lock = 2; _; _lock = 1; }
    constructor(uint256 fee, uint256 reward, uint256 starBonus, uint256 cap, uint256 ttl) {
        require(block.chainid == 6281971, "testnet only");
        owner = msg.sender; resolver = msg.sender; _config(fee, reward, starBonus, cap, ttl);
    }
    function _config(uint256 fee, uint256 reward, uint256 starBonus, uint256 cap, uint256 ttl) internal {
        require(fee > 0 && cap > 0 && ttl >= 60 && ttl <= 1 days, "bad config");
        require(reward <= cap, "bad config");
        entryFee = fee; completionReward = reward; perStarBonus = starBonus; maxReward = cap; runTtl = ttl;
        emit ConfigChanged(fee, reward, starBonus, cap, ttl);
    }
    receive() external payable { emit Funded(msg.sender, msg.value); }
    function fund() external payable { emit Funded(msg.sender, msg.value); }

    function rewardFor(uint8 stars) public view returns (uint256 r) {
        r = completionReward + uint256(stars) * perStarBonus; if (r > maxReward) r = maxReward;
    }
    function enter() external payable nonReentrant returns (uint256 runId) {
        require(!paused, "paused"); require(msg.value == entryFee, "wrong fee");
        require(address(this).balance >= reserved + maxReward, "pool low"); // balance includes msg.value
        runId = nextRunId++; runs[runId] = Run(msg.sender, uint64(block.timestamp), false); reserved += maxReward;
        emit RunStarted(runId, msg.sender, msg.value);
    }
    function complete(uint256 runId, uint8 stars) external nonReentrant {
        require(msg.sender == resolver || msg.sender == owner, "not resolver"); // pause blocks new entries only
        require(stars <= 3, "bad stars");
        Run storage r = runs[runId]; require(r.player != address(0), "no run"); require(!r.settled, "settled");
        require(block.timestamp <= r.startedAt + runTtl, "expired");
        uint256 amt = rewardFor(stars);
        r.settled = true; reserved -= maxReward;                          // effects
        require(address(this).balance >= amt, "insufficient pool");
        (bool ok,) = payable(r.player).call{value: amt}(""); require(ok, "send failed"); // interaction
        emit RunCompleted(runId, r.player, stars, amt);
    }
    function expire(uint256 runId) external {
        Run storage r = runs[runId]; require(r.player != address(0) && !r.settled, "no open run");
        require(block.timestamp > r.startedAt + runTtl, "not expired");
        r.settled = true; reserved -= maxReward; emit RunExpired(runId, r.player);
    }
    function isOpen(uint256 runId) external view returns (bool) {
        Run storage r = runs[runId]; return r.player != address(0) && !r.settled && block.timestamp <= r.startedAt + runTtl;
    }
    function available() public view returns (uint256) { uint256 b = address(this).balance; return b > reserved ? b - reserved : 0; }
    // ---- owner ----
    function setConfig(uint256 fee, uint256 reward, uint256 starBonus, uint256 cap, uint256 ttl) external onlyOwner {
        require(reserved == 0 || cap == maxReward, "open runs: keep cap"); _config(fee, reward, starBonus, cap, ttl);
    }
    function setResolver(address a) external onlyOwner { require(a != address(0)); resolver = a; emit ResolverChanged(a); }
    function setPaused(bool p) external onlyOwner { paused = p; emit Paused(p); }
    function transferOwnership(address a) external onlyOwner { require(a != address(0)); owner = a; }
    function withdraw(uint256 amount) external onlyOwner nonReentrant {
        require(amount <= available(), "reserved");
        (bool ok,) = payable(owner).call{value: amount}(""); require(ok, "send failed");
    }
}
