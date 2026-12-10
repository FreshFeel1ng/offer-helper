// page.evaluate 脚本：从页面全局对象（window.zpToken / window.token）和
// document.cookie（bst / __a）里挖 BOSS 接口需要的 zp_token、token。
// HttpOnly 读不到的情况由 firefox._extract_zp_headers 用 Playwright context.cookies() 兜底。
() => {
    // 1) 全局对象
    let zp_token = '', token = '';
    for (const k of Object.keys(window)) {
        try {
            const v = window[k];
            if (v && typeof v === 'object') {
                if (!zp_token && typeof v.zpToken === 'string') zp_token = v.zpToken;
                if (!token && typeof v.token === 'string') token = v.token;
            }
        } catch (e) {}
    }
    // 2) Cookie
    if (!zp_token) {
        const m = document.cookie.match(/(?:^|;\s*)bst=([^;]+)/);
        if (m) zp_token = decodeURIComponent(m[1]);
    }
    if (!token) {
        const m = document.cookie.match(/(?:^|;\s*)__a=([^;]+)/);
        if (m) token = m[1].split('.')[0];
    }
    return { zp_token, token };
}
