// SPDX-License-Identifier: MIT
// Author: 0xth3gh05t0fw1nt3r
pragma solidity 0.8.28;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/utils/ReentrancyGuardUpgradeable.sol";
import "@openzeppelin/contracts-upgradeable/utils/PausableUpgradeable.sol";
import "@aave/core-v3/contracts/interfaces/IPool.sol";
import "@aave/core-v3/contracts/interfaces/IPoolAddressesProvider.sol";
import "@aave/core-v3/contracts/protocol/libraries/types/DataTypes.sol";

// Chainlink Aggregator interface
interface IAggregatorV3 {
    function latestRoundData()
        external
        view
        returns (
            uint80 roundId,
            int256 answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80 answeredInRound
        );
}

contract BaseStables is Initializable, UUPSUpgradeable, OwnableUpgradeable, ReentrancyGuardUpgradeable, PausableUpgradeable {
    using SafeERC20 for IERC20;

    IPool public aavePool;
    IERC20 public usdc;
    address public treasury;

    // Chainlink price feeds: token => aggregator
    mapping(address => address) public priceFeeds;

    address[] public supportedStablecoins;
    address[] public supportedCollateral;
    address[] public dollarBackedTokens;
    uint256[] public defaultLockPeriods;

    uint256 public constant MIN_LOCK_PERIOD = 60;
    uint256 public constant MAX_LOCK_PERIOD = 365 days;
    uint256 public constant LIQUIDATION_THRESHOLD = 150;
    uint256 public constant LIQUIDATION_FEE = 5;
    uint256 public constant INTEREST_SHARE_PROTOCOL = 20;
    uint256 public constant INTEREST_SHARE_PROVIDERS = 80;
    uint256 public constant SECONDS_PER_YEAR = 365 * 24 * 60 * 60;
    uint256 public constant PRECISION = 1e18;
    uint256 public constant PRICE_STALENESS_THRESHOLD = 3600; // 1 hour
    uint256 public constant MAX_LIQUIDATION_CLOSE_FACTOR = 5000; // 50%

    struct Deposit {
        uint256 amount;
        uint256 lockEnd;
    }

    mapping(address => mapping(address => Deposit[])) public userDeposits;
    mapping(address => mapping(address => uint256)) public userBorrows;
    mapping(address => mapping(address => uint256)) public userCollateral;
    mapping(address => mapping(address => uint256)) public contractReserves;
    mapping(address => uint256) public maxBorrowPerToken;
    mapping(address => uint256) public minReserveThreshold;
    mapping(address => bool) public isBorrowingPaused;
    mapping(address => mapping(address => uint256)) public borrowStartTime;
    mapping(address => uint256) public accumulatedInterest;
    mapping(address => uint256) public totalBorrows;
    mapping(address => uint256) public totalSupply;

    struct InterestRateParams {
        uint256 optimalUtilization;
        uint256 baseRate;
        uint256 slope1;
        uint256 slope2;
    }
    mapping(address => InterestRateParams) public interestRateParams;

    event Supplied(address indexed user, address indexed token, uint256 amount, uint256 lockPeriod);
    event Withdrawn(address indexed user, address indexed token, uint256 amount, uint256 interest);
    event CollateralDeposited(address indexed user, address indexed token, uint256 amount);
    event CollateralWithdrawn(address indexed user, address indexed token, uint256 amount);
    event Borrowed(address indexed user, address indexed token, uint256 amount, uint256 collateralUsed);
    event Repaid(address indexed user, address indexed token, uint256 principal, uint256 interest);
    event Liquidated(address indexed user, address indexed token, uint256 debtAmount, uint256 collateralSeized, address collateralToken);
    event BorrowCapUpdated(address indexed token, uint256 oldCap, uint256 newCap);
    event ReserveThresholdUpdated(address indexed token, uint256 oldThreshold, uint256 newThreshold);
    event BorrowingPaused(address indexed token, bool paused);
    event InterestRateParamsUpdated(address indexed token, uint256 optimalUtilization, uint256 baseRate, uint256 slope1, uint256 slope2);
    event TreasuryUpdated(address indexed oldTreasury, address indexed newTreasury);
    event PriceFeedUpdated(address indexed token, address indexed feed);
    event BalanceUpdated(address indexed user, address indexed token, uint256 balance, uint256 yield);
    event SupportedStablecoinsUpdated(address[] oldStablecoins, address[] newStablecoins);

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function initialize(
        address _poolAddressProvider,
        address _usdc,
        address[] memory _supportedStablecoins,
        address[] memory _supportedCollateral,
        address[] memory _dollarBackedTokens,
        uint256[] memory _maxBorrowPerToken,
        uint256[] memory _minReserveThreshold,
        address _treasury,
        uint256[] memory _optimalUtilizations,
        uint256[] memory _baseRates,
        uint256[] memory _slope1s,
        uint256[] memory _slope2s,
        address[] memory _priceFeeds
    ) public initializer {
        __Ownable_init(msg.sender);
        __UUPSUpgradeable_init();
        __ReentrancyGuard_init();
        __Pausable_init();

        require(_poolAddressProvider != address(0), "E1");
        require(_usdc != address(0), "E2");
        require(_treasury != address(0), "E3");
        require(_supportedStablecoins.length > 0, "E4");
        require(_supportedCollateral.length > 0, "E5");
        require(_dollarBackedTokens.length > 0, "E6");
        require(_supportedStablecoins.length == _maxBorrowPerToken.length, "E7");
        require(_supportedStablecoins.length == _minReserveThreshold.length, "E8");
        require(_supportedStablecoins.length == _optimalUtilizations.length, "E9");
        require(_supportedStablecoins.length == _baseRates.length, "E10");
        require(_supportedStablecoins.length == _slope1s.length, "E11");
        require(_supportedStablecoins.length == _slope2s.length, "E12");
        require(_supportedStablecoins.length == _priceFeeds.length, "E13");

        IPoolAddressesProvider provider = IPoolAddressesProvider(_poolAddressProvider);
        aavePool = IPool(provider.getPool());
        usdc = IERC20(_usdc);
        treasury = _treasury;

        supportedStablecoins = _supportedStablecoins;
        supportedCollateral = _supportedCollateral;
        dollarBackedTokens = _dollarBackedTokens;

        defaultLockPeriods.push(30 days);
        defaultLockPeriods.push(60 days);
        defaultLockPeriods.push(120 days);

        for (uint256 i = 0; i < _supportedStablecoins.length; i++) {
            maxBorrowPerToken[_supportedStablecoins[i]] = _maxBorrowPerToken[i];
            minReserveThreshold[_supportedStablecoins[i]] = _minReserveThreshold[i];
            interestRateParams[_supportedStablecoins[i]] = InterestRateParams({
                optimalUtilization: _optimalUtilizations[i],
                baseRate: _baseRates[i],
                slope1: _slope1s[i],
                slope2: _slope2s[i]
            });
            priceFeeds[_supportedStablecoins[i]] = _priceFeeds[i];
            emit PriceFeedUpdated(_supportedStablecoins[i], _priceFeeds[i]);
        }
    }

    function _authorizeUpgrade(address newImplementation) internal override onlyOwner {}

    function updatePriceFeed(address token, address feed) external onlyOwner {
        require(token != address(0) && feed != address(0), "E1");
        priceFeeds[token] = feed;
        emit PriceFeedUpdated(token, feed);
    }

    function updateTreasury(address newTreasury) external onlyOwner {
        require(newTreasury != address(0), "E1"); // Invalid treasury address
        emit TreasuryUpdated(treasury, newTreasury);
        treasury = newTreasury;
    }

    function isValidLockPeriod(uint256 lockPeriod) internal view returns (bool) {
        if (lockPeriod >= MIN_LOCK_PERIOD && lockPeriod <= MAX_LOCK_PERIOD) {
            return true;
        }
        for (uint256 i = 0; i < defaultLockPeriods.length; i++) {
            if (lockPeriod == defaultLockPeriods[i]) {
                return true;
            }
        }
        return false;
    }

    function updateBorrowCap(address token, uint256 newCap) external onlyOwner {
        require(isSupportedStablecoin(token), "E1"); // Unsupported stable
        require(newCap > 0, "E2"); // Cap must be greater than 0
        if (!isDollarBacked(token)) {
            uint256 totalReserves = totalSupply[token];
            require(newCap <= totalReserves, "E3"); // Cap exceeds available reserves
            require(newCap >= minReserveThreshold[token], "E4"); // Cap below reserve threshold
        }
        emit BorrowCapUpdated(token, maxBorrowPerToken[token], newCap);
        maxBorrowPerToken[token] = newCap;
    }

    function updateReserveThreshold(address token, uint256 newThreshold) external onlyOwner {
        require(isSupportedStablecoin(token), "E1"); // Unsupported stable
        require(!isDollarBacked(token), "E2"); // Only for non-dollar-backed tokens
        uint256 totalReserves = totalSupply[token];
        require(newThreshold <= totalReserves, "E3"); // Threshold exceeds reserves
        require(newThreshold <= maxBorrowPerToken[token], "E4"); // Threshold exceeds borrow cap
        emit ReserveThresholdUpdated(token, minReserveThreshold[token], newThreshold);
        minReserveThreshold[token] = newThreshold;
    }

    function updateInterestRateParams(
        address token,
        uint256 optimalUtilization,
        uint256 baseRate,
        uint256 slope1,
        uint256 slope2
    ) external onlyOwner {
        require(isSupportedStablecoin(token), "E1"); // Unsupported stable
        require(optimalUtilization <= PRECISION, "E2"); // Invalid optimal utilization
        require(baseRate <= PRECISION, "E3"); // Invalid base rate
        require(slope1 <= PRECISION, "E4"); // Invalid slope1
        require(slope2 <= PRECISION, "E5"); // Invalid slope2
        interestRateParams[token] = InterestRateParams({
            optimalUtilization: optimalUtilization,
            baseRate: baseRate,
            slope1: slope1,
            slope2: slope2
        });
        emit InterestRateParamsUpdated(token, optimalUtilization, baseRate, slope1, slope2);
    }

    function pauseBorrowing(address token, bool paused) external onlyOwner {
        require(isSupportedStablecoin(token), "E1"); // Unsupported stable
        require(!isDollarBacked(token), "E2"); // Only for non-dollar-backed tokens
        isBorrowingPaused[token] = paused;
        emit BorrowingPaused(token, paused);
    }

    function transferOwnership(address newOwner) public override onlyOwner {
        require(newOwner != address(0), "E1"); // Zero address
        emit OwnershipTransferred(owner(), newOwner);
        _transferOwnership(newOwner);
    }

    function isDollarBacked(address token) internal view returns (bool) {
        for (uint256 i = 0; i < dollarBackedTokens.length; i++) {
            if (dollarBackedTokens[i] == token) return true;
        }
        return false;
    }

    function isSupportedStablecoin(address token) internal view returns (bool) {
        for (uint256 i = 0; i < supportedStablecoins.length; i++) {
            if (supportedStablecoins[i] == token) return true;
        }
        return false;
    }

    function isSupportedCollateral(address token) internal view returns (bool) {
        for (uint256 i = 0; i < supportedCollateral.length; i++) {
            if (supportedCollateral[i] == token) return true;
        }
        return false;
    }

    function getUtilizationRate(address token) internal view returns (uint256) {
        uint256 totalBorrowsForToken = totalBorrows[token];
        uint256 totalSupplyForToken = totalSupply[token];
        if (totalSupplyForToken == 0) return 0;
        return (totalBorrowsForToken * PRECISION) / totalSupplyForToken;
    }

    function getInterestRate(address token) internal view returns (uint256) {
        InterestRateParams memory params = interestRateParams[token];
        uint256 utilization = getUtilizationRate(token);
        if (utilization <= params.optimalUtilization) {
            return params.baseRate + (utilization * params.slope1) / params.optimalUtilization;
        } else {
            uint256 excessUtilization = utilization - params.optimalUtilization;
            uint256 excessDenominator = PRECISION - params.optimalUtilization;
            return params.baseRate + params.slope1 + (excessUtilization * params.slope2) / excessDenominator;
        }
    }

    function calculateInterest(uint256 principal, uint256 startTime, address token) internal view returns (uint256) {
        uint256 duration = block.timestamp - startTime;
        uint256 rate = getInterestRate(token);
        return (principal * rate * duration) / (PRECISION * SECONDS_PER_YEAR);
    }

    function getChainlinkPrice(address token) public view returns (uint256 price, uint256 updatedAt) {
        address feed = priceFeeds[token];
        require(feed != address(0), "No price feed");
        (uint80 roundId, int256 answer, , uint256 updated, uint80 answeredInRound) = IAggregatorV3(feed).latestRoundData();
        require(answer > 0, "Invalid price");
        require(updated > 0, "Round not complete");
        require(roundId == answeredInRound, "Stale price");
        require(block.timestamp - updated <= PRICE_STALENESS_THRESHOLD, "Price too old");
        price = uint256(answer);
        updatedAt = updated;
    }

    function validateOraclePrices(address token, address collateralToken) view
        internal
        returns (uint256 tokenPrice, uint256 collateralPrice)
    {
        (tokenPrice,) = getChainlinkPrice(token);
        (collateralPrice,) = getChainlinkPrice(collateralToken);
        require(tokenPrice > 0 && collateralPrice > 0, "Invalid prices");
    }

    function calculateCollateralToSeize(uint256 totalDebt, uint256 tokenPrice, uint256 collateralPrice)
        internal
        pure
        returns (uint256 collateralToSeize, uint256 feeAmount)
    {
        uint256 loanValue = (totalDebt * tokenPrice) / 1e18;
        uint256 debtValueWithFee = (loanValue * (100 + LIQUIDATION_FEE)) / 100;
        collateralToSeize = (debtValueWithFee * 1e6) / collateralPrice;
        feeAmount = (collateralToSeize * LIQUIDATION_FEE) / (100 + LIQUIDATION_FEE);
    }

    function deposit(address token, uint256 amount, uint256 lockPeriod) external {
        supply(token, amount, lockPeriod);
    }

    function depositCollateral(address token, uint256 amount) public nonReentrant whenNotPaused {
        require(amount > 0, "E1"); // Amount must be greater than 0
        require(isSupportedCollateral(token), "E2"); // Unsupported collateral
        require(IERC20(token).balanceOf(msg.sender) >= amount, "E3"); // Insufficient balance
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        if (isDollarBacked(token)) {
            IERC20(token).forceApprove(address(aavePool), amount);
            try aavePool.supply(token, amount, address(this), 0) {
                userCollateral[msg.sender][token] += amount;
            } catch Error(string memory reason) {
                revert(string.concat("E4: ", reason)); // Aave supply failed
            }
        }
        emit CollateralDeposited(msg.sender, token, amount);
    }

    function depositUSDCollateral(uint256 amount) external {
        depositCollateral(address(usdc), amount);
    }

    function supply(address token, uint256 amount, uint256 lockPeriod) public nonReentrant whenNotPaused {
        require(amount > 0, "E1"); // Amount must be greater than 0
        require(isValidLockPeriod(lockPeriod), "E2"); // Invalid lock period
        require(isSupportedStablecoin(token), "E3"); // Unsupported stablecoin
        require(IERC20(token).balanceOf(msg.sender) >= amount, "E4"); // Insufficient balance
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        if (isDollarBacked(token)) {
            IERC20(token).forceApprove(address(aavePool), amount);
            try aavePool.supply(token, amount, address(this), 0) {
            } catch Error(string memory reason) {
                revert(string.concat("E5: ", reason)); // Aave supply failed
            }
        } else {
            contractReserves[msg.sender][token] += amount;
        }
        userDeposits[msg.sender][token].push(Deposit({
            amount: amount,
            lockEnd: block.timestamp + lockPeriod
        }));
        totalSupply[token] += amount;
        emit Supplied(msg.sender, token, amount, lockPeriod);
    }

    function borrow(address token, uint256 amount, address collateralToken) external nonReentrant whenNotPaused {
        require(isSupportedStablecoin(token), "E1"); // Unsupported stablecoin
        require(isSupportedCollateral(collateralToken), "E2"); // Unsupported collateral
        require(amount > 0, "E3"); // Amount must be greater than 0
        require(userCollateral[msg.sender][collateralToken] > 0, "E4"); // No collateral deposited
        require(userBorrows[msg.sender][token] + amount <= maxBorrowPerToken[token], "E5"); // Token borrow cap exceeded
        require(!isBorrowingPaused[token], "E6"); // Borrowing paused for token

        (uint256 tokenPrice,) = getChainlinkPrice(token);

        uint256 collateralValue = userCollateral[msg.sender][collateralToken] * 1e12;
        uint256 loanValue = (amount * tokenPrice) / 1e18;
        require(collateralValue >= (loanValue * LIQUIDATION_THRESHOLD) / 100, "E9"); // Insufficient collateral

        if (isDollarBacked(token)) {
            IERC20(token).forceApprove(address(aavePool), amount);
            try aavePool.borrow(token, amount, 2, 0, address(this)) {
                IERC20(token).safeTransfer(msg.sender, amount);
            } catch Error(string memory reason) {
                revert(string.concat("E10: ", reason)); // Aave borrow failed
            }
        } else {
            uint256 totalReserves = totalSupply[token];
            require(totalReserves >= amount, "E11"); // Insufficient contract reserves
            require(totalReserves - amount >= minReserveThreshold[token], "E12"); // Below reserve threshold
            contractReserves[msg.sender][token] = sub(contractReserves[msg.sender][token], amount);
            IERC20(token).safeTransfer(msg.sender, amount);
        }
        userBorrows[msg.sender][token] += amount;
        totalBorrows[token] += amount;
        borrowStartTime[msg.sender][token] = block.timestamp;
        emit Borrowed(msg.sender, token, amount, userCollateral[msg.sender][collateralToken]);
    }

    function repay(address token, uint256 amount) external nonReentrant whenNotPaused {
        require(isSupportedStablecoin(token), "E1"); // Unsupported stablecoin
        require(amount > 0, "E2"); // Amount must be greater than 0
        uint256 userDebt = userBorrows[msg.sender][token];
        require(userDebt > 0, "E3"); // No outstanding debt
        uint256 interest = calculateInterest(userDebt, borrowStartTime[msg.sender][token], token);
        uint256 totalRepay = userDebt + interest;
        uint256 repayAmount = amount > totalRepay ? totalRepay : amount;
        require(IERC20(token).balanceOf(msg.sender) >= repayAmount, "E4"); // Insufficient balance
        IERC20(token).safeTransferFrom(msg.sender, address(this), repayAmount);
        uint256 principalRepaid = repayAmount > interest ? repayAmount - interest : 0;
        uint256 interestRepaid = repayAmount > interest ? interest : repayAmount;
        if (interestRepaid > 0) {
            uint256 protocolShare = (interestRepaid * INTEREST_SHARE_PROTOCOL) / 100;
            uint256 providerShare = interestRepaid - protocolShare;
            IERC20(token).safeTransfer(treasury, protocolShare);
            if (isDollarBacked(token)) {
                IERC20(token).forceApprove(address(aavePool), providerShare);
                try aavePool.supply(token, providerShare, address(this), 0) {
                } catch Error(string memory reason) {
                    revert(string.concat("E5: ", reason)); // Aave supply failed
                }
            } else {
                accumulatedInterest[token] += providerShare;
            }
        }
        if (principalRepaid > 0) {
            if (isDollarBacked(token)) {
                IERC20(token).forceApprove(address(aavePool), principalRepaid);
                try aavePool.repay(token, principalRepaid, 2, address(this)) returns (uint256) {
                } catch Error(string memory reason) {
                    revert(string.concat("E6: ", reason)); // Aave repay failed
                }
            } else {
                contractReserves[msg.sender][token] += principalRepaid;
                totalSupply[token] += principalRepaid;
                uint256 totalReserves = totalSupply[token];
                if (totalReserves >= minReserveThreshold[token] && isBorrowingPaused[token]) {
                    isBorrowingPaused[token] = false;
                    emit BorrowingPaused(token, false);
                }
            }
            userBorrows[msg.sender][token] = sub(userBorrows[msg.sender][token], principalRepaid);
            totalBorrows[token] = sub(totalBorrows[token], principalRepaid);
        }
        if (repayAmount >= totalRepay) {
            borrowStartTime[msg.sender][token] = 0;
        }
        emit Repaid(msg.sender, token, principalRepaid, interestRepaid);
    }

    function withdraw(address token, uint256 amount) external nonReentrant whenNotPaused {
        require(amount > 0, "E1"); // Amount must be greater than 0
        for (uint256 i = 0; i < supportedStablecoins.length; i++) {
            require(userBorrows[msg.sender][supportedStablecoins[i]] == 0, "E2"); // Repay loans before withdrawing
        }
        uint256 interest = 0;
        if (isDollarBacked(token) && userCollateral[msg.sender][token] >= amount) {
            try aavePool.withdraw(token, amount, msg.sender) {
                userCollateral[msg.sender][token] = sub(userCollateral[msg.sender][token], amount);
                emit CollateralWithdrawn(msg.sender, token, amount);
            } catch Error(string memory reason) {
                revert(string.concat("E3: ", reason)); // Aave withdraw failed
            }
        } else {
            uint256 totalWithdrawable = 0;
            Deposit[] storage deposits = userDeposits[msg.sender][token];
            for (uint256 i = 0; i < deposits.length; i++) {
                if (block.timestamp >= deposits[i].lockEnd) {
                    totalWithdrawable += deposits[i].amount;
                }
            }
            require(totalWithdrawable >= amount, "E4"); // Insufficient matured deposit balance
            if (!isDollarBacked(token)) {
                require(contractReserves[msg.sender][token] >= amount, "E5"); // Insufficient contract reserve
                uint256 totalDeposits = totalSupply[token];
                if (totalDeposits > 0) {
                    interest = (accumulatedInterest[token] * totalWithdrawable) / totalDeposits;
                    accumulatedInterest[token] = sub(accumulatedInterest[token], interest);
                    IERC20(token).safeTransfer(msg.sender, interest);
                }
                contractReserves[msg.sender][token] = sub(contractReserves[msg.sender][token], amount);
                totalSupply[token] = sub(totalSupply[token], amount);
                if (totalSupply[token] < minReserveThreshold[token]) {
                    isBorrowingPaused[token] = true;
                    emit BorrowingPaused(token, true);
                }
                IERC20(token).safeTransfer(msg.sender, amount);
            } else {
                try aavePool.withdraw(token, amount, msg.sender) {
                } catch Error(string memory reason) {
                    revert(string.concat("E6: ", reason)); // Aave withdraw failed
                }
                totalSupply[token] = sub(totalSupply[token], amount);
            }
            uint256 remainingAmount = amount;
            for (uint256 i = 0; i < deposits.length && remainingAmount > 0; i++) {
                if (block.timestamp >= deposits[i].lockEnd) {
                    if (deposits[i].amount <= remainingAmount) {
                        remainingAmount -= deposits[i].amount;
                        deposits[i].amount = 0;
                    } else {
                        deposits[i].amount -= remainingAmount;
                        remainingAmount = 0;
                    }
                }
            }
            for (uint256 i = deposits.length; i > 0; i--) {
                if (deposits[i - 1].amount == 0) {
                    deposits[i - 1] = deposits[deposits.length - 1];
                    deposits.pop();
                }
            }
            emit Withdrawn(msg.sender, token, amount, interest);
        }
    }

    function liquidate(address user, address token, address collateralToken) external nonReentrant whenNotPaused {
        require(isSupportedStablecoin(token), "E1"); // Unsupported stablecoin
        require(isSupportedCollateral(collateralToken), "E2"); // Unsupported collateral
        uint256 userDebt = userBorrows[user][token];
        require(userDebt > 0, "E3"); // No outstanding debt
        uint256 userCollateralAmount = userCollateral[user][collateralToken];
        require(userCollateralAmount > 0, "E4"); // No collateral to seize
        (uint256 tokenPrice, uint256 collateralPrice) = validateOraclePrices(token, collateralToken);
        uint256 interest = calculateInterest(userDebt, borrowStartTime[user][token], token);
        uint256 totalDebt = userDebt + interest;
        uint256 collateralValue = (userCollateralAmount * collateralPrice) / 1e6;
        uint256 loanValue = (totalDebt * tokenPrice) / 1e18;
        require(collateralValue < (loanValue * LIQUIDATION_THRESHOLD) / 100, "E5"); // Not undercollateralized
        (uint256 collateralToSeize, uint256 feeAmount) = calculateCollateralToSeize(totalDebt, tokenPrice, collateralPrice);
        require(collateralToSeize <= userCollateralAmount, "E6"); // Insufficient collateral to seize
        uint256 userReturn = sub(collateralToSeize, feeAmount);
        userCollateral[user][collateralToken] = sub(userCollateralAmount, collateralToSeize);
        userBorrows[user][token] = 0;
        totalBorrows[token] = sub(totalBorrows[token], userDebt);
        borrowStartTime[user][token] = 0;
        if (isDollarBacked(collateralToken)) {
            try aavePool.withdraw(collateralToken, collateralToSeize, address(this)) {
            } catch Error(string memory reason) {
                revert(string.concat("E7: ", reason)); // Aave withdraw failed
            }
        }
        IERC20(collateralToken).safeTransfer(treasury, feeAmount);
        if (userReturn > 0) {
            IERC20(collateralToken).safeTransfer(user, userReturn);
        }
        if (interest > 0) {
            uint256 protocolShare = (interest * INTEREST_SHARE_PROTOCOL) / 100;
            uint256 providerShare = interest - protocolShare;
            IERC20(token).safeTransfer(treasury, protocolShare);
            if (isDollarBacked(token)) {
                IERC20(token).forceApprove(address(aavePool), providerShare);
                try aavePool.supply(token, providerShare, address(this), 0) {
                } catch Error(string memory reason) {
                    revert(string.concat("E8: ", reason)); // Aave supply failed
                }
            } else {
                accumulatedInterest[token] += providerShare;
            }
        }
        if (isDollarBacked(token)) {
            IERC20(token).forceApprove(address(aavePool), userDebt);
            try aavePool.repay(token, userDebt, 2, address(this)) returns (uint256) {
            } catch Error(string memory reason) {
                revert(string.concat("E9: ", reason)); // Aave repay failed
            }
        } else {
            contractReserves[user][token] += userDebt;
            totalSupply[token] += userDebt;
            uint256 totalReserves = totalSupply[token];
            if (totalReserves >= minReserveThreshold[token] && isBorrowingPaused[token]) {
                isBorrowingPaused[token] = false;
                emit BorrowingPaused(token, false);
            }
        }
        emit Liquidated(user, token, totalDebt, collateralToSeize, collateralToken);
    }

    function isUndercollateralized(address user, address token, address collateralToken) public view returns (bool) {
        uint256 userDebt = userBorrows[user][token];
        if (userDebt == 0) return false;
        uint256 userCollateralAmount = userCollateral[user][collateralToken];
        if (userCollateralAmount == 0) return true;
        (uint256 tokenPrice,) = getChainlinkPrice(token);
        (uint256 collateralPrice,) = getChainlinkPrice(collateralToken);
        uint256 interest = calculateInterest(userDebt, borrowStartTime[user][token], token);
        uint256 totalDebt = userDebt + interest;
        uint256 loanValue = (totalDebt * tokenPrice) / 1e18;
        uint256 collateralValue = (userCollateralAmount * collateralPrice) / 1e6;
        return collateralValue < (loanValue * LIQUIDATION_THRESHOLD) / 100;
    }

    function getUserBalance(address user, address token) external view returns (uint256) {
        uint256 balance;
        uint256 yield;
        if (isDollarBacked(token)) {
            DataTypes.ReserveData memory reserveData = aavePool.getReserveData(token);
            address aTokenAddress = reserveData.aTokenAddress;
            uint256 aTokenBalance = IERC20(aTokenAddress).balanceOf(address(this));
            balance = 0;
            Deposit[] storage deposits = userDeposits[user][token];
            for (uint256 i = 0; i < deposits.length; i++) {
                balance += deposits[i].amount;
            }
            yield = balance > 0 ? (aTokenBalance * balance) / IERC20(token).balanceOf(address(this)) - balance : 0;
        } else {
            balance = 0;
            Deposit[] storage deposits = userDeposits[user][token];
            for (uint256 i = 0; i < deposits.length; i++) {
                balance += deposits[i].amount;
            }
            uint256 totalDeposits = totalSupply[token];
            yield = totalDeposits > 0 ? (accumulatedInterest[token] * balance) / totalDeposits : 0;
        }
        return balance + yield;
    }

    function sub(uint256 a, uint256 b) internal pure returns (uint256) {
        require(a >= b, "Subtraction underflow");
        return a - b;
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function emergencyWithdraw(address token, uint256 amount) external onlyOwner {
        require(paused(), "Only during pause");
        IERC20(token).safeTransfer(treasury, amount);
    }

    /**
 * @notice Updates the list of supported stablecoins.
 * @dev Only callable by the contract owner.
 *      Make sure to update related mappings if needed.
 * @param newStablecoins The new array of supported stablecoin addresses.
 */
function updateSupportedStablecoins(address[] calldata newStablecoins) external onlyOwner {
    require(newStablecoins.length > 0, "E1"); // Must provide at least one stablecoin
    address[] memory oldStablecoins = supportedStablecoins;
    supportedStablecoins = newStablecoins;
    emit SupportedStablecoinsUpdated(oldStablecoins, newStablecoins);
}

/**
 * @notice Returns the available liquidity for borrowing for a given token.
 * @param token The address of the stablecoin.
 * @return availableLiquidity The amount available for borrowing.
 */
function getAvailableLiquidity(address token) external view returns (uint256 availableLiquidity) {
    require(isSupportedStablecoin(token), "E1"); // Only for supported stablecoins
    if (isDollarBacked(token)) {
        // For dollar-backed tokens, you may want to fetch from Aave instead.
        // For now, return 0 to avoid misleading info.
        return 0;
    }
    uint256 totalSupplied = totalSupply[token];
    uint256 borrows = totalBorrows[token];
    uint256 minReserve = minReserveThreshold[token];
    if (totalSupplied < borrows + minReserve) {
        return 0;
    }
    return totalSupplied - borrows - minReserve;
}

}
