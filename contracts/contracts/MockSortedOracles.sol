// SPDX-License-Identifier: MIT
// Author: 0xth3gh05t0fw1nt3r
pragma solidity ^0.8.24;

contract MockSortedOracles {
    mapping(address => uint256) public rates;
    address public owner;
    
    event RateUpdated(address indexed token, uint256 newRate);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    
    modifier onlyOwner() {
        require(msg.sender == owner, "Not owner");
        _;
    }
    
    constructor() {
    owner = msg.sender;
    
    // Updated rates based on current market prices (August 2025)
    // All rates are normalized to 1e18 scale for compatibility with Ministables contract
    // Base reference: 1 USD = 1e18 units in the oracle system
    
    rates[0x471EcE3750Da237f93B8E339c536989b8978a438] = 300000000000000000;   // CELO (~$0.30)
    rates[0x765DE816845861e75A25fCA122bb6898B8B1282a] = 1000000000000000000;  // cUSD (~$1.00)
    rates[0xD8763CBa276a3738E6DE85b4b3bF5FDed6D6cA73] = 1100000000000000000;  // cEUR (~$1.10 EUR/USD)
    rates[0xe8537a3d056DA446677B9E9d6c5dB704EaAb4787] = 200000000000000000;   // cREAL (~$0.20 BRL/USD)
    rates[0x73F93dcc49cB8A239e2032663e9475dd5ef29A08] = 1700000000000000;     // eXOF (~$0.0017 XOF/USD)
    rates[0x456a3D042C0DbD3db53D5489e98dFb038553B0d0] = 7700000000000000;     // cKES (~$0.0077 KES/USD)
    rates[0x105d4A9306D2E55a71d2Eb95B81553AE1dC20d7B] = 18000000000000000;    // PUSO (~$0.018 PHP/USD)
    rates[0x8A567e2aE79CA692Bd748aB832081C45de4041eA] = 250000000000000;      // cCOP (~$0.00025 COP/USD)
    rates[0xfAeA5F3404bbA20D3cc2f8C4B0A888F55a3c7313] = 63000000000000000;    // cGHS (~$0.063 GHS/USD)
    rates[0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e] = 1000000000000000000;  // USDT (~$1.00)
    rates[0xcebA9300f2b948710d2653dD7B07f33A8B32118C] = 1000000000000000000;  // USDC (~$1.00)
    rates[0x4F604735c1cF31399C6E711D5962b2B3E0225AD3] = 1000000000000000000;  // USDGLO (~$1.00)
    rates[0xE2702Bd97ee33c88c8f6f92DA3B733608aa76F71] = 654000000000000;      // cNGN (~$0.000654 NGN/USD)
}
    
    function setRate(address token, uint256 newRate) external onlyOwner {
        rates[token] = newRate;
        emit RateUpdated(token, newRate);
    }
    
    function batchUpdateRates(address[] calldata tokens, uint256[] calldata newRates) external onlyOwner {
        require(tokens.length == newRates.length, "Array length mismatch");
        
        for (uint256 i = 0; i < tokens.length; i++) {
            rates[tokens[i]] = newRates[i];
            emit RateUpdated(tokens[i], newRates[i]);
        }
    }
    
    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "Zero address");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }
    
    function getMedianRate(address token) external view returns (uint256 rate, uint256 timestamp) {
        rate = rates[token];
        timestamp = block.timestamp;
        require(rate != 0, "No price feed");
    }
    
    // Convenience function to get multiple rates at once
    function getMultipleRates(address[] calldata tokens) external view returns (uint256[] memory rates_array, uint256 timestamp) {
        rates_array = new uint256[](tokens.length);
        timestamp = block.timestamp;
        
        for (uint256 i = 0; i < tokens.length; i++) {
            rates_array[i] = rates[tokens[i]];
            require(rates_array[i] != 0, "No price feed");
        }
    }
    
    // Emergency function to pause/unpause a specific token (set rate to 0)
    function pauseToken(address token) external onlyOwner {
        rates[token] = 0;
        emit RateUpdated(token, 0);
    }
}