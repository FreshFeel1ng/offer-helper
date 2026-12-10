// page.evaluate 脚本：从岗位卡片 DOM 抽 title/salary/company/company_id/city/
// experience/education/url/hr_name/hr_title。调用方：BossScraper._extract_job_cards。
//
// 已知问题（拆文件前就存在，未改动）：下面「脏数据过滤」那两行的正则把转义多写了一层
// —— `元\\/时` / `\\d+[-~]\\d+K` 在 Python 里是 `\\`，到 JS 就成了字面量反斜杠，
// 进而让 `/` 提前闭合、整段脚本在解析期抛 SyntaxError。也就是说这段 evaluate 一直失败，
// _extract_job_cards 靠 except 静默返回 []，搜索实际上走的是正文行解析兜底。
// 想修的话把那一行里的 `\\` 减半（`\/`、`\d`），但会重新启用 DOM 卡片解析路径，
// 结果会变，需要单独评估。
() => {
    const pickText = (root, selectors) => {
        for (const sel of selectors) {
            const el = root.querySelector(sel);
            const text = (el && el.innerText || '').trim();
            if (text) return text;
        }
        return '';
    };
    const linesOf = (root) => (root.innerText || '')
        .split('\n')
        .map(s => s.trim())
        .filter(Boolean);
    const cards = [];
    const seen = new Set();
    document.querySelectorAll('a[href*="/job_detail/"]').forEach(a => {
        const href = a.href || a.getAttribute('href') || '';
        if (!href || seen.has(href)) return;
        // 锁定岗位卡：必须用 [class*="job-card"] / [class*="search-job"] / .job-primary，
        // 不能用裸 li（会命中左侧筛选侧栏的 <li> 选项）
        const card = a.closest('.job-card-wrapper, .job-card-body, .job-primary, [class*="job-card-wrapper"], [class*="search-job-result"], [class*="job-list-box"]') || a;
        const lines = linesOf(card);
        let title = pickText(card, [
            '.job-name', '.job-title', '.job-card-left .job-name',
            '[class*="job-name"]', '[class*="job-title"]'
        ]) || (a.innerText || '').trim().split('\n')[0] || lines[0] || '';
        let salary = pickText(card, ['.salary', '.red', '[class*="salary"]'])
            || lines.find(x => /\d+[-~]\d+K/i.test(x)) || '';
        let company = pickText(card, [
            '.company-name', '.brand-name', '.company-text',
            '[class*="company-name"]', '[class*="brand-name"]'
        ]);
        // 兜底：card 里没 .company-name 时，从最近的 [class*="company-info"] 找
        if (!company) {
            const infoBlock = card.querySelector('[class*="company-info"]');
            if (infoBlock) company = clean(infoBlock.innerText);
        }
        // 脏数据过滤：company 不应包含经验/学历/薪资关键词（这些是其他字段）
        if (company && /经验|应届|在校|不限|学历|本科|硕士|博士|大专|中专|高中|元\\/时|元\\/月|\\d+[-~]\\d+K|\\d+-\\d+元|\\d+人以上|\\d+人/.test(company)) {
            company = '';
        }
        // 兜底：长度过短或纯数字也当作脏数据
        if (company && (company.length < 2 || /^\d+$/.test(company))) {
            company = '';
        }
        // companyId: 从公司名链接的 href 里取 /gongsi/<id>.html
        let companyId = '';
        const brandHref = card.querySelector('a[href*="/gongsi/"]')?.getAttribute('href') || '';
        const m = brandHref.match(/\/gongsi\/(?:job\/)?([0-9a-zA-Z]+~?)/);
        if (m) companyId = m[1];
        let city = pickText(card, ['.job-area', '[class*="job-area"]'])
            || lines.find(x => x.includes('·') && x.length < 40) || '';
        let experience = lines.find(x => /经验|应届|在校|不限/.test(x) && x.length < 30) || '';
        let education = lines.find(x => /本科|硕士|博士|大专|学历不限|中专|高中/.test(x) && x.length < 30) || '';
        if (!company) {
            company = lines.find(x =>
                x !== title && x !== salary && x !== city &&
                !/经验|应届|在校|不限|本科|硕士|博士|大专|学历|·|\d+[-~]\d+K/i.test(x) &&
                x.length > 1 && x.length < 40
            ) || '';
        }
        title = title.replace(/\s+/g, ' ').trim();
        // HR: extract from card
        let hrName = '';
        let hrTitle = '';
        // 1) 尝试多种选择器
        const hrEl = card.querySelector('[class*="info-public"], [class*="job-info"], [class*="hr-"], [class*="recruiter"], [class*="boss-name"], [class*="boss-title"], [class*="publisher"], [class*="boss-info"]');
        let hrText = hrEl ? (hrEl.innerText || '').trim() : '';
        // 2) 选择器没命中 → 从所有子元素找含HR关键词的元素
        if (!hrText) {
            const hrKeywords = ['人事','招聘','经理','主管','总监','HRBP','HR','负责人','助理','专员','猎头','顾问','HR','招聘者'];
            for (const el of card.querySelectorAll('*')) {
                const t = (el.innerText || '').trim();
                if (t.length > 1 && t.length < 50 && hrKeywords.some(k => t.includes(k))) {
                    // 排除太长的文本（可能是整个卡片）
                    if (t.split(/\n/).length <= 3) { hrText = t; break; }
                }
            }
        }
        // 3) 从文本行中正则匹配
        if (!hrText) {
            hrText = lines.find(x => /^[一-龥]{2,4}[\s·•·]+/.test(x) && /人事|招聘|经理|主管|总监|HRBP|HR|负责人|助理|专员|猎头|顾问/.test(x)) || '';
        }
        // 4) 尝试匹配 "XXX·YYY" 或 "XXX YYY" 格式（HR名字·职位）
        if (!hrText) {
            for (const line of lines) {
                const m = line.match(/^([一-龥]{2,4})[·•\s]+(.{2,20})$/);
                if (m && !/经验|应届|在校|不限|学历|本科|硕士|博士|大专|中专|高中|K|元|月薪|年薪/.test(line)) {
                    hrText = line; break;
                }
            }
        }
        // 5) 最后兜底：找含"立即沟通"附近的文字
        if (!hrText) {
            for (const el of card.querySelectorAll('[class*="btn"], [class*="chat"], [class*="start-chat"]')) {
                const parent = el.parentElement;
                if (parent) {
                    const sibs = parent.querySelectorAll(':scope > *');
                    for (const s of sibs) {
                        const t = (s.innerText || '').trim();
                        if (t && t !== (s.textContent||'').trim() && t.length < 30 && /[一-龥]{2,4}/.test(t)) {
                            hrText = t; break;
                        }
                    }
                }
            }
        }
        if (hrText) {
            const hm = hrText.match(/^([一-龥]{2,4})[\s·•·]+(.+)$/);
            if (hm) { hrName = hm[1]; hrTitle = hm[2].trim(); }
            else { hrName = hrText.substring(0, 4).replace(/[·•\s]/g, ''); }
        }
        if (title && salary) {
            seen.add(href);
            cards.push({title, salary, company, company_id: companyId, city, experience, education, url: href, hr_name: hrName, hr_title: hrTitle});
        }
    });
    return cards;
}
