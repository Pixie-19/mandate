// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

contract MandateManager {
    address public owner;
    address public curator;

    int24 public minTick;
    int24 public maxTick;

    bool public paused;

    event CuratorUpdated(address indexed oldCurator, address indexed newCurator);
    event TickBoundsUpdated(int24 minTick, int24 maxTick);
    event PauseUpdated(bool paused);

    error NotOwner();
    error NotCurator();
    error InvalidAddress();
    error InvalidTickBounds();
    error ContractPaused();

    constructor(address initialCurator, int24 initialMinTick, int24 initialMaxTick) {
        if (initialCurator == address(0)) revert InvalidAddress();

        if (initialMinTick >= initialMaxTick) {
            revert InvalidTickBounds();
        }

        owner = msg.sender;
        curator = initialCurator;
        minTick = initialMinTick;
        maxTick = initialMaxTick;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyCurator() {
        if (msg.sender != curator) revert NotCurator();
        if (paused) revert ContractPaused();
        _;
    }

    function updateCurator(address newCurator) external onlyOwner {
        if (newCurator == address(0)) revert InvalidAddress();

        address oldCurator = curator;
        curator = newCurator;

        emit CuratorUpdated(oldCurator, newCurator);
    }

    function updateTickBounds(int24 newMinTick, int24 newMaxTick) external onlyOwner {
        if (newMinTick >= newMaxTick) revert InvalidTickBounds();

        minTick = newMinTick;
        maxTick = newMaxTick;

        emit TickBoundsUpdated(newMinTick, newMaxTick);
    }

    function setPaused(bool shouldPause) external onlyOwner {
        paused = shouldPause;
        emit PauseUpdated(shouldPause);
    }

    function isTickRangeAllowed(int24 tickLower, int24 tickUpper) external view returns (bool) {
        return tickLower >= minTick && tickUpper <= maxTick;
    }
}
