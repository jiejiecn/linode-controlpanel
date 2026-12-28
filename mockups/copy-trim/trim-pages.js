/* COPY TRIM — "after" edits are limited to removing or shortening explanatory copy.
   No cards, KPIs, menus, fields, validation states, prices or table data are removed. */
(() => {
  const clean = s => (s || '').replace(/\s+/g, ' ').trim();
  const state = () => ({ items: [], removedChars: 0 });
  let audit = state();

  function hide(el, group) {
    if (!el) return;
    const text = clean(el.innerText || el.textContent);
    if (!text) return;
    audit.items.push({ action: 'hide', group, text });
    audit.removedChars += text.replace(/\s+/g, '').length;
    el.style.setProperty('display', 'none', 'important');
  }
  function hideAll(selector, group, root = document) {
    [...root.querySelectorAll(selector)].forEach(el => hide(el, group));
  }
  function replace(el, next, group) {
    if (!el) return;
    const before = clean(el.innerText || el.textContent);
    if (!before || before === next) return;
    audit.items.push({ action: 'shorten', group, text: before, replacement: next });
    audit.removedChars += Math.max(0, before.replace(/\s+/g, '').length - next.replace(/\s+/g, '').length);
    el.textContent = next;
  }
  function findText(text) {
    const want = clean(text);
    return [...document.querySelectorAll('body *')].find(el => clean(el.innerText) === want && !el.closest('#cr-style'));
  }

  function headerSubtitle() {
    hide(document.querySelector('.main > .hd.lum-hd .lum-page-title > p'), '页面头副标题');
  }

  function instances() {
    headerSubtitle();
  }

  function firewalls() {
    headerSubtitle();
  }

  function loadbalancerCreate() {
    const root = document.querySelector('.lbcreate');
    if (!root) throw new Error('load balancer create form not open');
    hide(root.querySelector('.htitle > p'), '页面头副标题');
    hideAll('.lbsec-head .desc', '步骤说明', root);
    hide(root.querySelector('.lbsourcebar .hint'), '证书范围说明');
    hideAll('.lbcert.upload small', '上传说明', root);
    hide(root.querySelector('.tlssetrow'), '不可编辑的平台默认值说明');
    hide(root.querySelector('.certnote'), '证书作用域与后续行为说明');
    hide(root.querySelector('.certfoot'), '规则型校验说明（应在校验失败时出现）');
    hide(root.querySelector('.lbc-privacy'), '与左侧重复的凭据处理说明');
    hide(root.querySelector('.lbc-auto'), '自动完成流程旁白');
    hide(root.querySelector('.lbc-costside'), '费用免责与计费方式旁白');
    hide(root.querySelector('.lbc-foot'), '重复的创建后说明');
    hide(root.querySelector('.lbcreate-foot'), '重复的页脚说明');
    const toggleHint = root.querySelector('.lb-httptoggle small');
    replace(toggleHint, '不自动跳转 HTTPS', '同一限制只保留一句短说明');
    const httpRule = [...root.querySelectorAll('.lbrule')].find(el => el.querySelector('.lbpill.http'));
    if (httpRule) {
      hide(httpRule.querySelector('.lbpolicy small'), '重复重定向说明');
      const redirect = httpRule.querySelector('.lbredirect');
      if (redirect) replace(redirect, '转发到后端 :80', '删除括号内解释');
    }
    const recommended = [...root.querySelectorAll('.cbchecks span')].find(el => clean(el.innerText) === 'recommended');
    hide(recommended, '重复的默认值标签');
  }

  function lkeCreate() {
    const root = document.querySelector('.lk-create-root');
    if (!root) throw new Error('LKE create form not open');
    hide(root.querySelector('.create-head p'), '页面头副标题');
    hide(root.querySelector('.sec-title p'), '章节说明');
    const rows = [...root.querySelectorAll('.form-row')];
    for (const row of rows) {
      const label = clean(row.querySelector('.form-label b')?.innerText);
      const small = row.querySelector('.form-label small');
      if (!small) continue;
      if (label === '地域') replace(small, '创建后不可更改', '只保留影响选择的约束');
      else hide(small, '字段名已说明，标签下解释');
    }
    // RegionPicker repeats the page purpose and annotates its own display.
    hide(root.querySelector('.rp-foot'), '地域选择器脚注');
    hide(root.querySelector('.rp-note'), '对界面自身的注释');
    const versionHint = [...root.querySelectorAll('.form-hint')].find(el => clean(el.innerText).startsWith('只能升级到下一个次版本'));
    replace(versionHint, '仅可逐次升级，不支持降级。', '版本说明缩短为影响决策的约束');
    const kubeNote = [...root.querySelectorAll('.pool-note span')].find(el => clean(el.innerText).startsWith('创建成功后'));
    replace(kubeNote,
      'kubeconfig 包含集群管理员凭据，下载需要 lke:read_write，请妥善保管。',
      '保留安全提醒，删掉功能介绍');
    hide(root.querySelector('.sum-cost p'), '空状态下的费用计算说明');
    hide(root.querySelector('.sum-note'), '与顶部「异步创建 · 约 2–5 分钟」重复');
  }

  window.__copyTrim = {
    audit: () => audit,
    apply(name) {
      audit = state();
      if (name === 'instances') instances();
      else if (name === 'firewalls') firewalls();
      else if (name === 'loadbalancer-create') loadbalancerCreate();
      else if (name === 'kubernetes-create') lkeCreate();
      else throw new Error('Unknown page ' + name);
      return audit;
    },
  };
})();
