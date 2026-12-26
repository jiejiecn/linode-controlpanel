// Cloud Firewall create / edit service for LUMEN.
//
// Linode API shape (v4):
//   POST /networking/firewalls                  label + rules + tags (status starts enabled)
//   PUT  /networking/firewalls/{id}             label / status / tags
//   PUT  /networking/firewalls/{id}/rules       replaces the WHOLE inbound + outbound set
//
// Metadata and rules are two different write endpoints. The service only calls the
// endpoints whose inputs actually changed, and returns real per-step outcomes so a
// failure can preserve the draft and retry just the failed part.
import { fetchAll, linodeFetch, LinodeError, scopeAllows } from './linode.js';
import {
  normalizeRuleSetInput, normalizeTags, validateFirewallLabel, rulesFingerprint,
} from '../web/firewall.js';

function apiError(e, prefix) {
  const status = e?.status >= 400 && e?.status < 500 ? e.status : 502;
  return new LinodeError(status, `${prefix}：${e?.message || e}`);
}

function annotate(firewall, account) {
  return firewall ? { ...firewall, accountId: account.id, accountName: account.name } : null;
}

function trimName(value) {
  return String(value == null ? '' : value).trim();
}

/**
 * @param {{ loadAccounts: () => any[] }} deps
 */
export function createFirewallService({ loadAccounts }) {
  function accountFor(accountId) {
    const account = loadAccounts().find(a => a.id === accountId);
    if (!account) throw new LinodeError(404, '账号不存在');
    return account;
  }

  function requireWrite(account) {
    if (!scopeAllows(account.scopes, 'firewall', 'read_write')) {
      throw new LinodeError(403, '该账号的 Token 没有防火墙（Firewalls）的读写权限，无法创建或编辑防火墙');
    }
  }

  function accountSummary(a) {
    return { id: a.id, name: a.name, email: a.email || '', username: a.username || '', canWrite: scopeAllows(a.scopes, 'firewall', 'read_write') };
  }

  async function freshFirewall(account, id) {
    try { return await linodeFetch(account.token, `/networking/firewalls/${encodeURIComponent(id)}`, { cache: false }); }
    catch (e) {
      if (e?.status === 404) throw new LinodeError(404, '防火墙不存在或已被删除');
      throw e;
    }
  }

  async function firewallList(account) {
    try { return await fetchAll(account.token, '/networking/firewalls'); }
    catch (e) { throw apiError(e, '读取防火墙列表失败'); }
  }

  function sameLabel(list, label, excludeId = null) {
    const key = label.toLowerCase();
    return list.find(f => String(f.id) !== String(excludeId) && String(f.label || '').toLowerCase() === key) || null;
  }

  function validatePayloadRules(rules) {
    const normalized = normalizeRuleSetInput(rules);
    if (normalized.errors.length) throw new LinodeError(400, normalized.errors.join('；'));
    return normalized.rules;
  }

  /** Accounts + (when editing) the current firewall, read fresh so an editor never starts from stale rules. */
  async function options(accountId = '', firewallId = '') {
    const accounts = loadAccounts().map(accountSummary);
    if (!firewallId) {
      return { accounts, account: null, firewall: null, can: { write: accounts.some(a => a.canWrite) } };
    }
    const account = accountFor(String(accountId || ''));
    let firewall;
    try { firewall = await freshFirewall(account, firewallId); }
    catch (e) { throw e instanceof LinodeError ? e : apiError(e, '读取防火墙失败'); }
    return {
      accounts,
      account: accountSummary(account),
      firewall: annotate(firewall, account),
      can: { write: scopeAllows(account.scopes, 'firewall', 'read_write') },
    };
  }

  async function create(body = {}) {
    const account = accountFor(String(body.accountId || ''));
    requireWrite(account);
    const label = trimName(body.label);
    const labelError = validateFirewallLabel(label);
    const tagResult = normalizeTags(body.tags);
    const rules = normalizeRuleSetInput(body.rules);
    const errors = [];
    if (labelError) errors.push(labelError);
    errors.push(...tagResult.errors);
    errors.push(...rules.errors);
    if (!body.rules || typeof body.rules !== 'object') errors.push('请填写防火墙规则与默认策略');
    if (errors.length) throw new LinodeError(400, [...new Set(errors)].join('；'));

    const existing = await firewallList(account);
    if (sameLabel(existing, label)) throw new LinodeError(400, `该账号下已存在同名防火墙「${label}」，请换一个名称`);

    const request = { label, rules: rules.rules };
    if (tagResult.tags.length) request.tags = tagResult.tags;
    let created;
    try { created = await linodeFetch(account.token, '/networking/firewalls', { method: 'POST', body: request }); }
    catch (e) { throw apiError(e, '创建防火墙失败'); }
    if (!created?.id) throw new LinodeError(502, 'Linode 未返回新建防火墙 ID');
    return {
      ok: true,
      partial: false,
      firewall: annotate(created, account),
      steps: [{ key: 'create', label: '创建防火墙', ok: true, message: null }],
      errors: [],
    };
  }

  /** Edit metadata and/or rules. Returns per-step results; HTTP 200 is still `ok:false` on a partial failure. */
  async function update(accountId, firewallId, body = {}) {
    const account = accountFor(String(accountId || ''));
    requireWrite(account);
    if (body.accountId !== undefined && String(body.accountId) !== account.id) {
      throw new LinodeError(400, '所属账号创建后不可更换');
    }
    let current;
    try { current = await linodeFetch(account.token, `/networking/firewalls/${encodeURIComponent(firewallId)}`, { cache: false }); }
    catch (e) {
      if (e?.status === 404) throw new LinodeError(404, '防火墙不存在或已被删除');
      throw apiError(e, '读取防火墙失败');
    }

    const formErrors = [];
    let label;
    if (body.label !== undefined) {
      label = trimName(body.label);
      const err = validateFirewallLabel(label);
      if (err) formErrors.push(err);
    }
    let tags;
    if (body.tags !== undefined) {
      const t = normalizeTags(body.tags);
      tags = t.tags;
      formErrors.push(...t.errors);
    }
    let status;
    if (body.status !== undefined) {
      status = String(body.status).toLowerCase();
      if (!['enabled', 'disabled'].includes(status)) formErrors.push('状态只能是 enabled 或 disabled');
    }
    let incomingRules = null;
    if (body.rules !== undefined) {
      const normalized = normalizeRuleSetInput(body.rules);
      if (normalized.errors.length) formErrors.push(...normalized.errors);
      else incomingRules = normalized.rules;
    }
    if (formErrors.length) throw new LinodeError(400, [...new Set(formErrors)].join('；'));

    const currentRulesResult = normalizeRuleSetInput(current.rules || {});
    if (currentRulesResult.errors.length) throw new LinodeError(502, '当前防火墙规则包含无法识别的数据，已停止编辑：' + currentRulesResult.errors.join('；'));
    const currentRules = currentRulesResult.rules;

    const labelChanged = label !== undefined && label !== current.label;
    const currentTags = Array.isArray(current.tags) ? current.tags.map(String) : [];
    const tagsChanged = tags !== undefined && JSON.stringify(tags) !== JSON.stringify(currentTags);
    const statusChanged = status !== undefined && status !== String(current.status || '').toLowerCase();
    const rulesChanged = incomingRules !== null && rulesFingerprint(incomingRules) !== rulesFingerprint(currentRules);
    const metadataChanged = labelChanged || tagsChanged || statusChanged;

    if (labelChanged) {
      const existing = await firewallList(account);
      if (sameLabel(existing, label, current.id)) throw new LinodeError(400, `该账号下已存在同名防火墙「${label}」，请换一个名称`);
    }

    if (!metadataChanged && !rulesChanged) {
      return {
        ok: true, partial: false, firewall: annotate(current, account), steps: [], errors: [],
        changes: { metadata: false, rules: false, count: 0 },
      };
    }

    const metaBody = {};
    if (labelChanged) metaBody.label = label;
    if (tagsChanged) metaBody.tags = tags;
    if (statusChanged) metaBody.status = status;
    const base = `/networking/firewalls/${encodeURIComponent(current.id)}`;
    const steps = [];
    let latest = current;
    let metadataApplied = false;

    if (metadataChanged) {
      try {
        const updated = await linodeFetch(account.token, base, { method: 'PUT', body: metaBody });
        if (updated?.id) latest = updated;
        else latest = { ...current, ...metaBody };
        metadataApplied = true;
        steps.push({ key: 'details', label: '更新基本信息', ok: true, message: null });
      } catch (e) {
        steps.push({ key: 'details', label: '更新基本信息', ok: false, message: e?.message || String(e) });
        let fresh = null; try { fresh = await freshFirewall(account, current.id); } catch {}
        return {
          ok: false, partial: false, firewall: annotate(fresh || current, account), steps,
          errors: [`更新基本信息失败：${e?.message || e}`],
          changes: { metadata: true, rules: rulesChanged, applied: { metadata: false, rules: false } },
        };
      }
    }

    if (rulesChanged) {
      try {
        const updatedRules = await linodeFetch(account.token, `${base}/rules`, { method: 'PUT', body: incomingRules });
        if (updatedRules && typeof updatedRules === 'object') {
          latest = { ...latest, rules: { ...(latest.rules || {}), ...updatedRules } };
        }
        steps.push({ key: 'rules', label: '更新规则', ok: true, message: null });
        try { latest = (await linodeFetch(account.token, base, { cache: false })) || latest; } catch {}
      } catch (e) {
        steps.push({ key: 'rules', label: '更新规则', ok: false, message: e?.message || String(e) });
        let fresh = null; try { fresh = await freshFirewall(account, current.id); } catch {}
        return {
          ok: false, partial: metadataApplied, firewall: annotate(fresh || latest, account), steps,
          errors: [`更新规则失败：${e?.message || e}`],
          changes: { metadata: metadataChanged, rules: true, applied: { metadata: metadataApplied, rules: false } },
        };
      }
    }

    if (!rulesChanged) {
      try { latest = (await linodeFetch(account.token, base, { cache: false })) || latest; } catch {}
    }
    return {
      ok: true, partial: false, firewall: annotate(latest, account), steps, errors: [],
      changes: { metadata: metadataChanged, rules: rulesChanged, applied: { metadata: metadataChanged, rules: rulesChanged } },
    };
  }

  return { options, create, update };
}
