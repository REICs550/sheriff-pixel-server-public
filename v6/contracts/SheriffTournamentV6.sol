// SPDX-License-Identifier: MIT
// SheriffTournament v6 — Daily + Weekly Tournament Pots for Sheriff Pixel pay-to-play on DogeOS (TESTNET first).
// Replaces the v5 house-funded prize pool: every payout comes from the entries of that round's pot, so a pot can never run out.
//  * potType 0 = Daily (1 DOGE entry, roundId = timestamp / 1 days), potType 1 = Weekly (5 DOGE entry, roundId = timestamp / 7 days).
//  * Difficulty (0 Deputy 1.0x, 1 Sheriff 1.5x, 2 Marshal 2.0x) only multiplies leaderboard POINTS (server-verified); the entry fee
//    depends only on the pot.
//  * Unlimited retries; every entry adds to the round's pot; only a wallet's best score counts (off-chain leaderboard).
//  * After the round ends the resolver posts the Top 1-3 unique wallets; prizes are CREDITED (pull) so a reverting recipient can
//    never block finalization. 5% house fee; 1 unique player = 100% refund (no fee); 2 players = 62.5/37.5 of the 95%; 3+ = 50/30/20.
//  * If a round is still not finalized 3 days after it ended, any entrant can refund their own entries 100%.
//  * Roles reused from v5: owner (Ownable2Step), resolver, voucherSigner, pauseGuardian (pauses NEW ENTRIES only), feeRecipient.
//  * No SELFDESTRUCT, no randomness.
pragma solidity ^0.8.26;

contract SheriffTournamentV6 {
    struct Round {
        uint128 pot; uint64 uniquePlayers; uint64 totalEntries;
        bool finalized; bool refunding;
    }

    uint8 public constant POT_DAILY = 0; uint8 public constant POT_WEEKLY = 1;
    uint16 public constant HOUSE_FEE_BPS = 500;           // 5%
    uint32 public constant REFUND_GRACE = 3 days;
    uint64 public constant MAX_VOUCHER_TTL = 1 hours;
    uint8 public constant FLAG_ELIGIBLE = 1; uint8 public constant FLAG_AGE_OK = 2;
    bytes32 public constant ENTRY_TYPEHASH = keccak256("Entry(address player,uint8 potType,uint64 roundId,uint8 difficulty,uint8 flags,bytes8 region,uint256 nonce,uint64 deadline)");
    bytes32 private constant DOMAIN_TYPEHASH = keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    address public owner; address public pendingOwner;
    address public resolver; address public voucherSigner; address public pauseGuardian; address public feeRecipient;
    bool public paused;
    uint256 public immutable expectedChainId;
    bytes32 private immutable _domainSeparator;

    uint256[2] public entryFee;
    uint16[3] public scoreMultX100;
    uint256 public nextEntryId = 1;
    uint256 public totalClaimable;

    mapping(uint8 => mapping(uint64 => Round)) public rounds;
    mapping(uint8 => mapping(uint64 => mapping(address => uint256))) public paidOf;
    mapping(uint8 => mapping(uint64 => mapping(address => uint32))) public entriesOf;
    mapping(uint8 => mapping(uint64 => mapping(address => bool))) public refundedOf;
    mapping(address => uint256) public claimable;
    mapping(address => uint64) public voucherNonce;
    mapping(bytes8 => bool) public blockedRegion;

    event Entered(uint8 indexed potType, uint64 indexed roundId, address indexed player, uint8 difficulty, uint256 entryId, uint256 amount);
    event RoundFinalized(uint8 indexed potType, uint64 indexed roundId, uint256 pot, uint256 fee, address[] winners, uint256[] payouts, uint256[] scores);
    event Credited(address indexed to, uint256 amount);
    event Claimed(address indexed to, address indexed by, uint256 amount);
    event RoundRefundOpened(uint8 indexed potType, uint64 indexed roundId);
    event EntryRefunded(uint8 indexed potType, uint64 indexed roundId, address indexed player, uint256 amount);
    event RoleChanged(bytes32 indexed role, address account);
    event Paused(bool paused, address by);
    event RegionBlocked(bytes8 region, bool blocked);
    event OwnershipTransferStarted(address indexed to); event OwnershipTransferred(address indexed from, address indexed to);

    struct Roles { address resolver; address voucherSigner; address pauseGuardian; address feeRecipient; }

    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }
    modifier onlyResolver() { require(msg.sender == resolver, "not resolver"); _; }
    uint256 private _lock = 1;
    modifier nonReentrant() { require(_lock == 1, "reentrant"); _lock = 2; _; _lock = 1; }

    constructor(uint256 chainId_, Roles memory r, uint256 dailyFee, uint256 weeklyFee) {
        require(chainId_ != 0 && dailyFee > 0 && weeklyFee > 0, "bad init");
        owner = msg.sender; expectedChainId = chainId_;
        _domainSeparator = keccak256(abi.encode(DOMAIN_TYPEHASH, keccak256("SheriffTournament"), keccak256("6"), chainId_, address(this)));
        _setRoles(r);
        entryFee[POT_DAILY] = dailyFee; entryFee[POT_WEEKLY] = weeklyFee;
        scoreMultX100 = [100, 150, 200];
        emit OwnershipTransferred(address(0), msg.sender);
    }

    function roundLength(uint8 potType) public pure returns (uint256) { require(potType <= 1, "bad pot"); return potType == POT_DAILY ? 1 days : 7 days; }
    function currentRoundId(uint8 potType) public view returns (uint64) { return uint64(block.timestamp / roundLength(potType)); }
    function roundStart(uint8 potType, uint64 roundId) public pure returns (uint256) { return uint256(roundId) * roundLength(potType); }
    function roundEnd(uint8 potType, uint64 roundId) public pure returns (uint256) { return (uint256(roundId) + 1) * roundLength(potType); }
    function domainSeparator() public view returns (bytes32) { require(block.chainid == expectedChainId, "wrong chain"); return _domainSeparator; }
    function getRound(uint8 potType, uint64 roundId) external view returns (uint256 pot, uint256 uniquePlayers, uint256 totalEntries, bool finalized, bool refunding, uint256 end, uint256 refundAt) {
        Round storage r = rounds[potType][roundId];
        return (r.pot, r.uniquePlayers, r.totalEntries, r.finalized, r.refunding, roundEnd(potType, roundId), roundEnd(potType, roundId) + REFUND_GRACE);
    }
    function previewSplit(uint256 pot, uint256 n) public pure returns (uint256 fee, uint256[] memory payouts) {
        if (n == 0) return (0, new uint256[](0));
        if (n == 1) { payouts = new uint256[](1); payouts[0] = pot; return (0, payouts); }
        fee = pot * HOUSE_FEE_BPS / 10000; uint256 rest = pot - fee;
        if (n == 2) { payouts = new uint256[](2); payouts[0] = rest * 6250 / 10000; payouts[1] = rest - payouts[0]; return (fee, payouts); }
        payouts = new uint256[](3); payouts[1] = rest * 3000 / 10000; payouts[2] = rest * 2000 / 10000;
        payouts[0] = rest - payouts[1] - payouts[2];
    }
    function entryDigest(address player, uint8 potType, uint64 roundId, uint8 difficulty, uint8 flags, bytes8 region, uint256 nonce, uint64 deadline) public view returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator(), keccak256(abi.encode(ENTRY_TYPEHASH, player, potType, roundId, difficulty, flags, region, nonce, deadline))));
    }

    function enter(uint8 potType, uint64 roundId, uint8 difficulty, uint256 nonce, uint64 deadline, uint8 flags, bytes8 region, bytes calldata sig)
        external payable nonReentrant returns (uint256 entryId)
    {
        require(!paused, "paused");
        require(potType <= 1, "bad pot");
        require(difficulty <= 2, "bad difficulty");
        require(roundId == currentRoundId(potType), "wrong round");
        require(msg.value == entryFee[potType], "wrong fee");
        require(block.timestamp <= deadline && deadline <= block.timestamp + MAX_VOUCHER_TTL, "voucher expired");
        require(flags & (FLAG_ELIGIBLE | FLAG_AGE_OK) == (FLAG_ELIGIBLE | FLAG_AGE_OK), "not eligible");
        require(!blockedRegion[region], "region blocked");
        require(nonce == voucherNonce[msg.sender], "bad nonce");
        require(_recover(entryDigest(msg.sender, potType, roundId, difficulty, flags, region, nonce, deadline), sig) == voucherSigner, "bad voucher");
        voucherNonce[msg.sender] = uint64(nonce) + 1;
        Round storage r = rounds[potType][roundId];
        require(!r.finalized && !r.refunding, "round closed");
        if (entriesOf[potType][roundId][msg.sender] == 0) r.uniquePlayers += 1;
        entriesOf[potType][roundId][msg.sender] += 1;
        paidOf[potType][roundId][msg.sender] += msg.value;
        r.pot += uint128(msg.value); r.totalEntries += 1;
        entryId = nextEntryId++;
        emit Entered(potType, roundId, msg.sender, difficulty, entryId, msg.value);
    }

    function claim() external nonReentrant returns (uint256 amount) { return _claim(msg.sender); }
    function claimFor(address user) external nonReentrant returns (uint256 amount) { return _claim(user); }
    function _claim(address user) internal returns (uint256 amount) {
        amount = claimable[user]; require(amount > 0, "nothing to claim");
        claimable[user] = 0; totalClaimable -= amount;
        (bool ok,) = payable(user).call{value: amount}(""); require(ok, "transfer failed");
        emit Claimed(user, msg.sender, amount);
    }

    function refundExpiredRound(uint8 potType, uint64 roundId) external nonReentrant returns (uint256 amount) {
        require(potType <= 1, "bad pot");
        require(block.timestamp >= roundEnd(potType, roundId) + REFUND_GRACE, "refund not open");
        Round storage r = rounds[potType][roundId];
        require(!r.finalized, "round finalized");
        if (!r.refunding) { r.refunding = true; emit RoundRefundOpened(potType, roundId); }
        require(!refundedOf[potType][roundId][msg.sender], "already refunded");
        amount = paidOf[potType][roundId][msg.sender]; require(amount > 0, "no entries");
        refundedOf[potType][roundId][msg.sender] = true;
        claimable[msg.sender] += amount; totalClaimable += amount;
        emit EntryRefunded(potType, roundId, msg.sender, amount);
        emit Credited(msg.sender, amount);
    }

    function finalizeRound(uint8 potType, uint64 roundId, address[] calldata winners, uint256[] calldata scores) external onlyResolver nonReentrant {
        require(potType <= 1, "bad pot");
        require(block.timestamp >= roundEnd(potType, roundId), "round not ended");
        Round storage r = rounds[potType][roundId];
        require(!r.finalized, "already finalized");
        require(!r.refunding, "round refunding");
        uint256 n = r.uniquePlayers; uint256 k = n < 3 ? n : 3;
        require(winners.length == k && scores.length == k, "wrong winner count");
        for (uint256 i = 0; i < k; i++) {
            require(entriesOf[potType][roundId][winners[i]] > 0, "winner not entered");
            for (uint256 j = 0; j < i; j++) require(winners[i] != winners[j], "duplicate winner");
            if (i > 0) require(scores[i] <= scores[i - 1], "scores not ordered");
        }
        r.finalized = true;
        (uint256 fee, uint256[] memory payouts) = previewSplit(r.pot, n);
        for (uint256 i = 0; i < k; i++) { claimable[winners[i]] += payouts[i]; emit Credited(winners[i], payouts[i]); }
        if (fee > 0) { claimable[feeRecipient] += fee; emit Credited(feeRecipient, fee); }
        totalClaimable += r.pot;
        emit RoundFinalized(potType, roundId, r.pot, fee, winners, payouts, scores);
    }

    function pause() external { require(msg.sender == pauseGuardian || msg.sender == owner, "not guardian"); paused = true; emit Paused(true, msg.sender); }
    function unpause() external onlyOwner { paused = false; emit Paused(false, msg.sender); }
    function setRoles(Roles calldata r) external onlyOwner { _setRoles(r); }
    function setRegionBlocked(bytes8 region, bool b) external onlyOwner { blockedRegion[region] = b; emit RegionBlocked(region, b); }
    function transferOwnership(address to) external onlyOwner { pendingOwner = to; emit OwnershipTransferStarted(to); }
    function acceptOwnership() external { require(msg.sender == pendingOwner && msg.sender != address(0), "not pending owner");
        emit OwnershipTransferred(owner, msg.sender); owner = msg.sender; pendingOwner = address(0); }

    function _setRoles(Roles memory r) internal {
        require(r.resolver != address(0) && r.voucherSigner != address(0) && r.pauseGuardian != address(0) && r.feeRecipient != address(0), "zero role");
        resolver = r.resolver; voucherSigner = r.voucherSigner; pauseGuardian = r.pauseGuardian; feeRecipient = r.feeRecipient;
        emit RoleChanged("resolver", r.resolver); emit RoleChanged("voucherSigner", r.voucherSigner);
        emit RoleChanged("pauseGuardian", r.pauseGuardian); emit RoleChanged("feeRecipient", r.feeRecipient);
    }
    function _recover(bytes32 digest, bytes calldata sig) internal pure returns (address) {
        require(sig.length == 65, "bad sig len");
        bytes32 rr; bytes32 s; uint8 v;
        assembly { rr := calldataload(sig.offset) s := calldataload(add(sig.offset, 32)) v := byte(0, calldataload(add(sig.offset, 64))) }
        if (v < 27) v += 27;
        require(v == 27 || v == 28, "bad sig v");
        require(uint256(s) <= 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0, "bad sig s");
        address a = ecrecover(digest, v, rr, s); require(a != address(0), "bad sig"); return a;
    }
}
