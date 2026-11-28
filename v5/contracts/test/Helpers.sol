// SPDX-License-Identifier: MIT
// Test-only helpers for the v5 suite (never deployed): a contract-wallet player whose receive() can reject or try to re-enter.
pragma solidity ^0.8.26;
interface IArcade {
    function enter(uint8, uint8, bytes8, uint64, bytes calldata) external payable returns (uint256);
    function acceptReward(uint256, uint8, uint32, uint8, uint256) external;
    function withdrawOwed() external; function settle(uint256) external; function sweepFees() external returns (uint256);
}
contract ContractPlayer {
    IArcade public a; uint8 public mode; // 0 reject, 1 accept, 2 try re-entry (withdrawOwed) then accept
    constructor(IArcade a_) { a = a_; }
    function setMode(uint8 m) external { mode = m; }
    function enter(uint8 t, uint8 f, bytes8 r, uint64 e, bytes calldata s) external payable returns (uint256) { return a.enter{value: msg.value}(t, f, r, e, s); }
    function accept(uint256 id, uint8 o, uint32 ts, uint8 h, uint256 amt) external { a.acceptReward(id, o, ts, h, amt); }
    function pull() external { a.withdrawOwed(); }
    receive() external payable {
        if (mode == 0) revert("no thanks");
        if (mode == 2) { a.withdrawOwed(); }
    }
}
