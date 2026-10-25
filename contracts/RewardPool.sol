// SPDX-License-Identifier: MIT
// TESTNET-ONLY reward pool for DogeOS Chikyu (chain 6281971). Owner-only payout, per-address daily cap.
pragma solidity ^0.8.26;
contract RewardPool {
    address public owner; uint256 public dailyCap;
    mapping(address => mapping(uint256 => uint256)) public paidOn; // addr => day => wei
    event Paid(address indexed to, uint256 amount, uint256 day);
    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }
    constructor(uint256 _dailyCap) { require(block.chainid == 6281971, "testnet only"); owner = msg.sender; dailyCap = _dailyCap; }
    receive() external payable {}
    function payout(address payable to, uint256 amount) external onlyOwner {
        uint256 day = block.timestamp / 1 days;
        require(paidOn[to][day] + amount <= dailyCap, "daily cap");
        paidOn[to][day] += amount;
        (bool ok,) = to.call{value: amount}(""); require(ok, "send failed");
        emit Paid(to, amount, day);
    }
    function setDailyCap(uint256 c) external onlyOwner { dailyCap = c; }
    function withdraw(uint256 a) external onlyOwner { (bool ok,) = payable(owner).call{value: a}(""); require(ok); }
}
