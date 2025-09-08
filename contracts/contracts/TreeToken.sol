// SPDX-License-Identifier: MIT
// Author: 0xth3gh05t0fw1nt3r

pragma solidity ^0.8.28;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/access/Ownable.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol"; 
import "@openzeppelin/contracts/utils/Pausable.sol";

contract TreeToken is ERC20, Ownable, ReentrancyGuard, Pausable {
    
    // Tree submission structure
    struct TreeSubmission {
        uint256 id;
        address submitter;
        string species;
        string imageHash; // IPFS hash
        int256 latitude;
        int256 longitude;
        uint256 timestamp;
        uint256 tokensRewarded;
        bool verified;
    }
    
    // Species rarity levels
    enum RarityLevel { COMMON, UNCOMMON, RARE, VERY_RARE, LEGENDARY }
    
    // Species configuration
    struct SpeciesConfig {
        string name;
        RarityLevel rarity;
        uint256 baseReward; // Base tokens for this species
        bool isActive;
    }
    
    // State variables
    mapping(string => SpeciesConfig) public speciesConfig;
    mapping(uint256 => TreeSubmission) public treeSubmissions;
    mapping(address => uint256[]) public userSubmissions;
    mapping(address => bool) public authorizedVerifiers; // Backend addresses that can verify
    
    uint256 public nextSubmissionId = 1;
    uint256 public totalTreesSubmitted;
    uint256 public totalTreesVerified;
    
    // Events
    event TreeSubmitted(
        uint256 indexed submissionId,
        address indexed submitter,
        string species,
        int256 latitude,
        int256 longitude
    );
    
    event TreeVerified(
        uint256 indexed submissionId,
        address indexed submitter,
        uint256 tokensRewarded
    );
    
    event SpeciesConfigured(
        string species,
        RarityLevel rarity,
        uint256 baseReward
    );
    
    event VerifierUpdated(address verifier, bool authorized);
    
    // Modifiers
    modifier onlyVerifier() {
        require(authorizedVerifiers[msg.sender] || msg.sender == owner(), "Not authorized verifier");
        _;
    }
    
    constructor(string memory name, string memory symbol) 
        ERC20(name, symbol) 
        Ownable(msg.sender)
    {
        // Set initial species configurations
        _configureInitialSpecies();
        
        // Mint initial supply to contract for rewards
        _mint(address(this), 10000000 * 10**decimals()); // 10M tokens
    }
    
    /**
     * @dev Submit a new tree for verification
     */
    function submitTree(
        string memory _species,
        string memory _imageHash,
        int256 _latitude,
        int256 _longitude
    ) external whenNotPaused nonReentrant {
        require(bytes(_species).length > 0, "Species cannot be empty");
        require(bytes(_imageHash).length > 0, "Image hash cannot be empty");
        require(speciesConfig[_species].isActive, "Species not recognized");
        
        uint256 submissionId = nextSubmissionId++;
        
        treeSubmissions[submissionId] = TreeSubmission({
            id: submissionId,
            submitter: msg.sender,
            species: _species,
            imageHash: _imageHash,
            latitude: _latitude,
            longitude: _longitude,
            timestamp: block.timestamp,
            tokensRewarded: 0,
            verified: false
        });
        
        userSubmissions[msg.sender].push(submissionId);
        totalTreesSubmitted++;
        
        emit TreeSubmitted(submissionId, msg.sender, _species, _latitude, _longitude);
    }
    
    /**
     * @dev Verify a tree submission and mint rewards (called by backend)
     */
    function verifyTree(uint256 _submissionId) external onlyVerifier {
        TreeSubmission storage submission = treeSubmissions[_submissionId];
        require(submission.id != 0, "Submission does not exist");
        require(!submission.verified, "Tree already verified");
        
        SpeciesConfig memory config = speciesConfig[submission.species];
        require(config.isActive, "Species not active");
        
        // Calculate reward based on rarity
        uint256 reward = _calculateReward(config.rarity, config.baseReward);
        
        // Mark as verified
        submission.verified = true;
        submission.tokensRewarded = reward;
        totalTreesVerified++;
        
        // Transfer tokens from contract to submitter
        require(balanceOf(address(this)) >= reward, "Insufficient contract balance");
        _transfer(address(this), submission.submitter, reward);
        
        emit TreeVerified(_submissionId, submission.submitter, reward);
    }
    
    /**
     * @dev Configure species rarity and rewards
     */
    function configureSpecies(
        string memory _species,
        RarityLevel _rarity,
        uint256 _baseReward
    ) external onlyOwner {
        speciesConfig[_species] = SpeciesConfig({
            name: _species,
            rarity: _rarity,
            baseReward: _baseReward,
            isActive: true
        });
        
        emit SpeciesConfigured(_species, _rarity, _baseReward);
    }
    
    /**
     * @dev Batch configure multiple species
     */
    function batchConfigureSpecies(
    string[] memory _species,
    RarityLevel[] memory _rarities,
    uint256[] memory _baseRewards
) external onlyOwner {
    require(
        _species.length == _rarities.length && 
        _rarities.length == _baseRewards.length,
        "Array lengths must match"
    );
    
    for (uint256 i = 0; i < _species.length; i++) {
        this.configureSpecies(_species[i], _rarities[i], _baseRewards[i]);
    }
}
    
    /**
     * @dev Update verifier authorization
     */
    function setVerifier(address _verifier, bool _authorized) external onlyOwner {
        authorizedVerifiers[_verifier] = _authorized;
        emit VerifierUpdated(_verifier, _authorized);
    }
    
    /**
     * @dev Deactivate a species
     */
    function deactivateSpecies(string memory _species) external onlyOwner {
        speciesConfig[_species].isActive = false;
    }
    
    /**
     * @dev Calculate reward based on rarity
     */
    function _calculateReward(RarityLevel _rarity, uint256 _baseReward) 
        internal 
        pure 
        returns (uint256) 
    {
        if (_rarity == RarityLevel.COMMON) return _baseReward;
        if (_rarity == RarityLevel.UNCOMMON) return _baseReward * 2;
        if (_rarity == RarityLevel.RARE) return _baseReward * 5;
        if (_rarity == RarityLevel.VERY_RARE) return _baseReward * 10;
        if (_rarity == RarityLevel.LEGENDARY) return _baseReward * 25;
        return _baseReward;
    }
    
    /**
     * @dev Set up initial species for Nairobi/Kenya context
     */
    function _configureInitialSpecies() internal {
        // Common species (50 tokens base)
        speciesConfig["Eucalyptus"] = SpeciesConfig("Eucalyptus", RarityLevel.COMMON, 50 * 10**decimals(), true);
        speciesConfig["Jacaranda"] = SpeciesConfig("Jacaranda", RarityLevel.COMMON, 50 * 10**decimals(), true);
        speciesConfig["Flame Tree"] = SpeciesConfig("Flame Tree", RarityLevel.COMMON, 50 * 10**decimals(), true);
        
        // Uncommon species (100 tokens base)
        speciesConfig["Mukwa"] = SpeciesConfig("Mukwa", RarityLevel.UNCOMMON, 50 * 10**decimals(), true);
        speciesConfig["Mvule"] = SpeciesConfig("Mvule", RarityLevel.UNCOMMON, 50 * 10**decimals(), true);
        
        // Rare species (250 tokens base)
        speciesConfig["Meru Oak"] = SpeciesConfig("Meru Oak", RarityLevel.RARE, 50 * 10**decimals(), true);
        speciesConfig["East African Yellowwood"] = SpeciesConfig("East African Yellowwood", RarityLevel.RARE, 50 * 10**decimals(), true);
        
        // Very rare (500 tokens base)
        speciesConfig["Elgon Teak"] = SpeciesConfig("Elgon Teak", RarityLevel.VERY_RARE, 50 * 10**decimals(), true);
        
        // Legendary (1250 tokens base)
        speciesConfig["Muthithi"] = SpeciesConfig("Muthithi", RarityLevel.LEGENDARY, 50 * 10**decimals(), true);
    }
    
    // View functions
    function getUserSubmissions(address _user) external view returns (uint256[] memory) {
        return userSubmissions[_user];
    }
    
    function getSpeciesReward(string memory _species) external view returns (uint256) {
        SpeciesConfig memory config = speciesConfig[_species];
        return _calculateReward(config.rarity, config.baseReward);
    }
    
    function isSpeciesActive(string memory _species) external view returns (bool) {
        return speciesConfig[_species].isActive;
    }
    
    // Emergency functions
    function pause() external onlyOwner {
        _pause();
    }
    
    function unpause() external onlyOwner {
        _unpause();
    }
    
    function withdrawTokens(uint256 _amount) external onlyOwner {
        require(balanceOf(address(this)) >= _amount, "Insufficient balance");
        _transfer(address(this), owner(), _amount);
    }
}