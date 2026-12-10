// page.evaluate 脚本：判断当前页面是否真的有「可见的」登录/扫码面板。
// 调用方：BossScraper._login_prompt_visible —— 之前已用正文关键词过滤，
// 这里只做最后一道可见性确认（避免把隐藏的登录弹窗 DOM 当成掉线）。
() => {
    const visible = el => {
        if (!el) return false;
        const style = getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        const ariaHidden = el.getAttribute('aria-hidden');
        return style
            && style.display !== 'none'
            && style.visibility !== 'hidden'
            && style.opacity !== '0'
            && ariaHidden !== 'true'
            && rect.width > 0
            && rect.height > 0;
    };

    const selectors = [
        'input[placeholder*="手机号"]',
        'input[placeholder*="验证码"]',
        'input[type="password"]',
        '.qrcode-img',
        'img[class*="qrcode"]',
        '[class*="login-panel"]',
        '[class*="login-modal"]',
        '[class*="sign-form"]',
        '[class*="user-sign"]',
    ];

    return selectors.some(sel =>
        Array.from(document.querySelectorAll(sel)).some(visible)
    );
}
