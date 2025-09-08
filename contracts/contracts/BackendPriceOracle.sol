// SPDX-License-Identifier: MIT
// Author: 0xth3gh05t0fw1nt3r
pragma solidity ^0.8.24;

import "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";

/**
 * @title BackendPriceOracle (UUPS upgradeable)
 * @notice On-chain oracle adapter that derives USD prices from Mento SortedOracles.
 *         - Prices are USD per token, normalized to 1e18
 *         - Exposes getMedianRate(address) to match `Ministables` interface
 *         - No off-chain updaters required; owner can configure feed overrides and 1:1 USD tokens
 */
interface ISortedOracles {
    function medianRate(address rateFeedId) external view returns (uint256 numerator, uint256 denominator);
}

contract BackendPriceOracle is Initializable, UUPSUpgradeable, OwnableUpgradeable {
    struct FeedConfig {
        // rateFeedId used with SortedOracles. If zero, defaults to the token address.
        address rateFeedId;
        // When true, the feed returns USD per token directly (e.g., relayed USD feeds).
        // When false, the feed is CELO/token and will be combined with CELO/USD.
        bool isDirectUsd;
        // When true, the token is treated as 1 USD (e.g., cUSD, native USD-pegged tokens).
        bool isDollarBacked;
    }

    // SortedOracles contract address
    address public sortedOracles;
    // cUSD token address (used as the CELO/USD rate feed ID in SortedOracles)
    address public cUsdToken;

    // token => configuration
    mapping(address => FeedConfig) public feedConfigs;
    // Index of known tokens (for off-chain discovery)
    address[] private knownTokens;
    mapping(address => bool) private isKnownToken;

    // Events
    event SortedOraclesUpdated(address indexed oldAddr, address indexed newAddr);
    event CUsdTokenUpdated(address indexed oldAddr, address indexed newAddr);
    event FeedConfigured(address indexed token, address rateFeedId, bool isDirectUsd, bool isDollarBacked);
    event TokenRegistered(address indexed token);

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function initialize(address _sortedOracles, address _cUsdToken) public initializer {
        __Ownable_init(msg.sender);
        __UUPSUpgradeable_init();
        require(_sortedOracles != address(0), "E1");
        require(_cUsdToken != address(0), "E2");
        sortedOracles = _sortedOracles;
        cUsdToken = _cUsdToken;
        emit SortedOraclesUpdated(address(0), _sortedOracles);
        emit CUsdTokenUpdated(address(0), _cUsdToken);
        // Default: cUSD is treated as 1 USD
        feedConfigs[_cUsdToken] = FeedConfig({ rateFeedId: _cUsdToken, isDirectUsd: true, isDollarBacked: true });
        _registerToken(_cUsdToken);
    }

    function _authorizeUpgrade(address newImplementation) internal override onlyOwner {}

    function setSortedOracles(address _sortedOracles) external onlyOwner {
        require(_sortedOracles != address(0), "E1");
        emit SortedOraclesUpdated(sortedOracles, _sortedOracles);
        sortedOracles = _sortedOracles;
    }

    function setCUsdToken(address _cUsdToken) external onlyOwner {
        require(_cUsdToken != address(0), "E2");
        emit CUsdTokenUpdated(cUsdToken, _cUsdToken);
        cUsdToken = _cUsdToken;
        // ensure it's registered with default behavior
        FeedConfig storage cfg = feedConfigs[_cUsdToken];
        cfg.rateFeedId = _cUsdToken;
        cfg.isDirectUsd = true;
        cfg.isDollarBacked = true;
        _registerToken(_cUsdToken);
    }

    /**
     * @notice Configure how a token's price is sourced from SortedOracles.
     * @param token The token whose price we want
     * @param rateFeedId The feed id for SortedOracles (0 to default to token)
     * @param isDirectUsd True if the feed returns USD/token directly; false if it returns CELO/token
     * @param isDollarBacked True to hardcode the price to 1e18 (USD-pegged), timestamp = block.timestamp
     */
    function setFeedConfig(address token, address rateFeedId, bool isDirectUsd, bool isDollarBacked) external onlyOwner {
        require(token != address(0), "E3");
        FeedConfig storage cfg = feedConfigs[token];
        cfg.rateFeedId = rateFeedId;
        cfg.isDirectUsd = isDirectUsd;
        cfg.isDollarBacked = isDollarBacked;
        _registerToken(token);
        emit FeedConfigured(token, rateFeedId, isDirectUsd, isDollarBacked);
    }

    function _registerToken(address token) internal {
        if (!isKnownToken[token]) {
            isKnownToken[token] = true;
            knownTokens.push(token);
            emit TokenRegistered(token);
        }
    }

    /**
     * @notice Returns all tokens that have been configured.
     */
    function getKnownTokens() external view returns (address[] memory) {
        return knownTokens;
    }

    /**
     * @notice Core read-only method expected by `Ministables`.
     * @dev Returns (USD per token scaled to 1e18, timestamp). Reverts if no price available.
     *
     * Priority:
     *  - If token is marked dollar-backed: 1e18, block.timestamp
     *  - If direct USD feed: price = num * 1e18 / den (from SortedOracles); timestamp = block.timestamp
     *  - Else (default CELO route):
     *      usdPerCelo = medianRate(cUSD)
     *      tokenPerCelo = medianRate(token or override)
     *      price = (usdPerCelo * 1e18) / tokenPerCelo
     *      timestamp = block.timestamp
     */
    function getMedianRate(address token) external view returns (uint256 rate1e18, uint256 timestamp) {
        require(token != address(0), "E4");
        FeedConfig memory cfg = feedConfigs[token];

        if (cfg.isDollarBacked) {
            return (1e18, block.timestamp);
        }

        address feedId = cfg.rateFeedId == address(0) ? token : cfg.rateFeedId;
        ISortedOracles so = ISortedOracles(sortedOracles);

        if (cfg.isDirectUsd) {
            require(!_isOldestReportExpired(address(so), feedId), "E5");
            (uint256 num, uint256 den) = so.medianRate(feedId);
            require(den > 0 && num > 0, "E6");
            // scale to 1e18
            rate1e18 = (num * 1e18) / den;
            timestamp = block.timestamp;
            return (rate1e18, timestamp);
        }

        // Default: CELO path
        require(!_isOldestReportExpired(address(so), cUsdToken), "E7");
        (uint256 usdNum, uint256 usdDen) = so.medianRate(cUsdToken);
        require(usdDen > 0 && usdNum > 0, "E8");
        uint256 usdPerCelo1e18 = (usdNum * 1e18) / usdDen;

        require(!_isOldestReportExpired(address(so), feedId), "E9");
        (uint256 tokNum, uint256 tokDen) = so.medianRate(feedId);
        require(tokDen > 0 && tokNum > 0, "E10");
        uint256 tokenPerCelo1e18 = (tokNum * 1e18) / tokDen;

        // USD per token = usdPerCelo / tokenPerCelo
        require(tokenPerCelo1e18 > 0, "E11");
        rate1e18 = (usdPerCelo1e18 * 1e18) / tokenPerCelo1e18;
        timestamp = block.timestamp;
        require(rate1e18 > 0, "E12");
    }

    function _isOldestReportExpired(address sortedOraclesAddr, address feedId) internal view returns (bool expired) {
        (bool ok, bytes memory data) = sortedOraclesAddr.staticcall(abi.encodeWithSignature("isOldestReportExpired(address)", feedId));
        if (ok && data.length >= 32) {
            // Some variants may return (bool) or (bool,uint256)
            expired = abi.decode(data, (bool));
        } else {
            // If function not available, do not consider expired (follow docs permissively)
            expired = false;
        }
    }
}

