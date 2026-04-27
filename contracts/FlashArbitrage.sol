// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// ═══════════════════════════════════════════════════════════════════════════════
//  FlashArbitrage — fully self-contained, zero external imports
//  Inlines: ReentrancyGuard, Ownable, IERC20, SafeERC20, Aave V3, UniV2, UniV3
// ═══════════════════════════════════════════════════════════════════════════════

// ── IERC20 ────────────────────────────────────────────────────────────────────
interface IERC20 {
    function totalSupply() external view returns (uint256);
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function allowance(address owner, address spender) external view returns (uint256);
    function approve(address spender, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

// ── Aave V3 ───────────────────────────────────────────────────────────────────
interface IPoolAddressesProvider {
    function getPool() external view returns (address);
}

interface IPool {
    function flashLoan(
        address receiverAddress,
        address[] calldata assets,
        uint256[] calldata amounts,
        uint256[] calldata modes,
        address onBehalfOf,
        bytes calldata params,
        uint16 referralCode
    ) external;
}

// ── Uniswap V2 ────────────────────────────────────────────────────────────────
interface IUniswapV2Router {
    function swapExactTokensForTokens(
        uint256 amountIn,
        uint256 amountOutMin,
        address[] calldata path,
        address to,
        uint256 deadline
    ) external returns (uint256[] memory amounts);

    function getAmountsOut(uint256 amountIn, address[] calldata path)
        external view returns (uint256[] memory amounts);
}

// ── Uniswap V3 ────────────────────────────────────────────────────────────────
interface ISwapRouter {
    struct ExactInputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24  fee;
        address recipient;
        uint256 deadline;
        uint256 amountIn;
        uint256 amountOutMinimum;
        uint160 sqrtPriceLimitX96;
    }

    struct ExactInputParams {
        bytes   path;
        address recipient;
        uint256 deadline;
        uint256 amountIn;
        uint256 amountOutMinimum;
    }

    function exactInputSingle(ExactInputSingleParams calldata params)
        external payable returns (uint256 amountOut);

    function exactInput(ExactInputParams calldata params)
        external payable returns (uint256 amountOut);
}

// ═══════════════════════════════════════════════════════════════════════════════
contract FlashArbitrage {

    // ── Inline ReentrancyGuard ─────────────────────────────────────────────────
    uint256 private _status;
    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED     = 2;

    modifier nonReentrant() {
        require(_status != _ENTERED, "FA: reentrant call");
        _status = _ENTERED;
        _;
        _status = _NOT_ENTERED;
    }

    // ── Inline Ownable ─────────────────────────────────────────────────────────
    address private _owner;

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    modifier onlyOwner() {
        require(msg.sender == _owner, "FA: not owner");
        _;
    }

    function owner() public view returns (address) { return _owner; }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "FA: zero address");
        emit OwnershipTransferred(_owner, newOwner);
        _owner = newOwner;
    }

    // ── Inline SafeERC20 helpers ───────────────────────────────────────────────
    function _safeTransfer(address token, address to, uint256 amount) internal {
        (bool ok, bytes memory data) = token.call(
            abi.encodeWithSelector(IERC20.transfer.selector, to, amount)
        );
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "FA: transfer failed");
    }

    function _safeApprove(address token, address spender, uint256 amount) internal {
        // Reset first to handle USDT-style approval race
        (bool ok1,) = token.call(
            abi.encodeWithSelector(IERC20.approve.selector, spender, 0)
        );
        require(ok1, "FA: approve reset failed");
        (bool ok2, bytes memory data) = token.call(
            abi.encodeWithSelector(IERC20.approve.selector, spender, amount)
        );
        require(ok2 && (data.length == 0 || abi.decode(data, (bool))), "FA: approve failed");
    }

    // ── Constants ─────────────────────────────────────────────────────────────
    IPoolAddressesProvider public immutable AAVE_ADDRESSES_PROVIDER;
    uint256 private constant AAVE_PREMIUM_BPS = 9;    // 0.09%
    uint256 private constant BPS              = 10_000;
    uint256 private constant MAX_HOPS         = 6;

    // ── Storage ───────────────────────────────────────────────────────────────
    mapping(address => bool) public approvedRouters;
    mapping(address => bool) public approvedTokens;

    // ── Structs ───────────────────────────────────────────────────────────────
    struct SwapStep {
        address router;
        address tokenIn;
        address tokenOut;
        uint24  fee;          // V3 fee tier (0 for V2)
        bool    isV3;
        uint256 minAmountOut;
    }

    struct ArbitrageParams {
        address   flashLoanToken;
        uint256   flashLoanAmount;
        SwapStep[] swapPath;
        bytes32   opportunityId;
        uint256   minProfit;
    }

    struct CallbackData {
        ArbitrageParams params;
        address         initiator;
    }

    // ── Events ────────────────────────────────────────────────────────────────
    event ArbitrageExecuted(
        address indexed token,
        uint256 amountIn,
        uint256 profit,
        uint256 gasUsed,
        bytes32 indexed opportunityId
    );
    event RouterApproved(address indexed router, bool approved);
    event TokenApproved(address indexed token,  bool approved);
    event EmergencyWithdraw(address indexed token, uint256 amount);

    // ── Constructor ───────────────────────────────────────────────────────────
    constructor(address aaveProvider) {
        _owner   = msg.sender;
        _status  = _NOT_ENTERED;
        AAVE_ADDRESSES_PROVIDER = IPoolAddressesProvider(aaveProvider);
        emit OwnershipTransferred(address(0), msg.sender);
    }

    // ── Admin ─────────────────────────────────────────────────────────────────
    function setRouterApproval(address router, bool approved) external onlyOwner {
        approvedRouters[router] = approved;
        emit RouterApproved(router, approved);
    }

    function setTokenApproval(address token, bool approved) external onlyOwner {
        approvedTokens[token] = approved;
        emit TokenApproved(token, approved);
    }

    function batchApproveRouters(address[] calldata routers, bool approved) external onlyOwner {
        for (uint256 i; i < routers.length; ++i) {
            approvedRouters[routers[i]] = approved;
            emit RouterApproved(routers[i], approved);
        }
    }

    function batchApproveTokens(address[] calldata tokens, bool approved) external onlyOwner {
        for (uint256 i; i < tokens.length; ++i) {
            approvedTokens[tokens[i]] = approved;
            emit TokenApproved(tokens[i], approved);
        }
    }

    // ── Execute arbitrage ─────────────────────────────────────────────────────
    function executeArbitrage(ArbitrageParams calldata params)
        external
        nonReentrant
        onlyOwner
    {
        require(params.swapPath.length >= 2,         "FA: path < 2 hops");
        require(params.swapPath.length <= MAX_HOPS,  "FA: path > 6 hops");
        require(params.flashLoanAmount > 0,           "FA: zero loan");
        require(approvedTokens[params.flashLoanToken],"FA: token not approved");

        _validatePath(params.swapPath);

        uint256 gasBefore = gasleft();

        address pool = AAVE_ADDRESSES_PROVIDER.getPool();

        address[] memory assets  = new address[](1);
        uint256[] memory amounts = new uint256[](1);
        uint256[] memory modes   = new uint256[](1);
        assets[0]  = params.flashLoanToken;
        amounts[0] = params.flashLoanAmount;
        modes[0]   = 0; // no-debt flash loan

        IPool(pool).flashLoan(
            address(this),
            assets,
            amounts,
            modes,
            address(this),
            abi.encode(CallbackData({ params: params, initiator: msg.sender })),
            0
        );

        // Sweep profit to owner
        uint256 profit = IERC20(params.flashLoanToken).balanceOf(address(this));
        if (profit > 0) {
            _safeTransfer(params.flashLoanToken, _owner, profit);
            emit ArbitrageExecuted(
                params.flashLoanToken,
                params.flashLoanAmount,
                profit,
                gasBefore - gasleft(),
                params.opportunityId
            );
        }
    }

    // ── Aave flash-loan callback ──────────────────────────────────────────────
    function executeOperation(
        address[] calldata assets,
        uint256[] calldata amounts,
        uint256[] calldata premiums,
        address initiator,
        bytes calldata data
    ) external returns (bool) {
        require(msg.sender == AAVE_ADDRESSES_PROVIDER.getPool(), "FA: bad caller");
        require(initiator == address(this),                      "FA: bad initiator");

        CallbackData memory cb = abi.decode(data, (CallbackData));
        uint256 repay = amounts[0] + premiums[0];

        uint256 out = _runSwaps(cb.params.swapPath, amounts[0]);

        require(out >= repay + cb.params.minProfit, "FA: profit too low");

        _safeApprove(assets[0], msg.sender, repay);
        return true;
    }

    // ── Swap chain ────────────────────────────────────────────────────────────
    function _runSwaps(SwapStep[] memory path, uint256 amountIn)
        internal returns (uint256 out)
    {
        out = amountIn;
        for (uint256 i; i < path.length; ++i) {
            require(approvedRouters[path[i].router], "FA: router not approved");
            out = path[i].isV3 ? _swapV3(path[i], out) : _swapV2(path[i], out);
        }
    }

    function _swapV2(SwapStep memory step, uint256 amountIn)
        internal returns (uint256)
    {
        _safeApprove(step.tokenIn, step.router, amountIn);
        address[] memory path = new address[](2);
        path[0] = step.tokenIn;
        path[1] = step.tokenOut;
        uint256[] memory amounts = IUniswapV2Router(step.router)
            .swapExactTokensForTokens(amountIn, step.minAmountOut, path, address(this), block.timestamp);
        return amounts[amounts.length - 1];
    }

    function _swapV3(SwapStep memory step, uint256 amountIn)
        internal returns (uint256)
    {
        _safeApprove(step.tokenIn, step.router, amountIn);
        return ISwapRouter(step.router).exactInputSingle(
            ISwapRouter.ExactInputSingleParams({
                tokenIn:           step.tokenIn,
                tokenOut:          step.tokenOut,
                fee:               step.fee,
                recipient:         address(this),
                deadline:          block.timestamp,
                amountIn:          amountIn,
                amountOutMinimum:  step.minAmountOut,
                sqrtPriceLimitX96: 0
            })
        );
    }

    // ── Path validation ───────────────────────────────────────────────────────
    function _validatePath(SwapStep[] calldata path) internal view {
        for (uint256 i; i < path.length; ++i) {
            require(approvedRouters[path[i].router],  "FA: router not approved");
            require(approvedTokens[path[i].tokenIn],  "FA: tokenIn not approved");
            require(approvedTokens[path[i].tokenOut], "FA: tokenOut not approved");
            if (i > 0) {
                require(path[i].tokenIn == path[i - 1].tokenOut, "FA: path gap");
            }
        }
        require(
            path[path.length - 1].tokenOut == path[0].tokenIn,
            "FA: not circular"
        );
    }

    // ── Emergency ─────────────────────────────────────────────────────────────
    function emergencyWithdrawToken(address token) external onlyOwner {
        uint256 bal = IERC20(token).balanceOf(address(this));
        if (bal > 0) {
            _safeTransfer(token, _owner, bal);
            emit EmergencyWithdraw(token, bal);
        }
    }

    function emergencyWithdrawETH() external onlyOwner {
        uint256 bal = address(this).balance;
        if (bal > 0) {
            (bool ok,) = _owner.call{value: bal}("");
            require(ok, "FA: ETH transfer failed");
        }
    }

    receive() external payable {}
}
