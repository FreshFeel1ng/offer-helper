// page.evaluate 脚本：从详情页正文/选择器里抽招聘者姓名（hrName）和头衔（hrTitle）。
// 调用方：BossScraper.fetch_detail；抽不到时 Python 侧还会用正文行再兜一次。
() => {
    const body = document.body.innerText || '';
    const lines = body.split('\n').map(l => l.trim()).filter(Boolean);
    let hrName = '', hrTitle = '';
    for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        // BOSS直聘招聘者区域: 通常 "HR" "招聘者" "经理" 等标识
        if (l.includes('HR') || l.includes('招聘者') || l.includes('招聘经理') ||
            l.includes('人事') || l.includes('HRBP') || l.includes('猎头')) {
            // 上一行或当前行可能是名字
            if (i > 0 && lines[i-1].length <= 6 && !/\d|省|市|区|路|号|招聘|公司|BOSS/.test(lines[i-1])) {
                hrName = lines[i-1];
            }
            hrTitle = l;
            break;
        }
    }
    // 也尝试用选择器找招聘者信息区域
    const bossSelectors = [
        '.boss-info-attr', '.boss-info', '.recruiter-info',
        '.boss-name', '.recruiter-name', '[class*="boss"]',
    ];
    for (const sel of bossSelectors) {
        const el = document.querySelector(sel);
        if (el && el.innerText.trim()) {
            const t = el.innerText.trim();
            if (t.length <= 15) {
                if (!hrName) hrName = t;
                break;
            }
        }
    }
    return {hrName, hrTitle};
}
