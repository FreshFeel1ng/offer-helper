// page.evaluate 脚本：收集详情页链接（href + 前 60 字文本）。
// 调用方：BossScraper._extract_links，用于把正文行解析出的岗位和真实链接对上号。
()=>{
    const r=[];const s=new Set();
    document.querySelectorAll('a[href*="/job_detail/"]').forEach(a=>{
        const h=a.href,t=(a.innerText||'').trim();
        if(h&&t&&!s.has(h)&&t.length<60){s.add(h);r.push({href:h,title:t.substring(0,60)});}
    });return r;
}
