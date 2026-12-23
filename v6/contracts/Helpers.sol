// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;
contract Rejector { receive() external payable { revert("nope"); } }
