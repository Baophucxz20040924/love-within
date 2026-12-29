import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ADMIN_EMAIL, ADMIN_MAX_EMBER, AdminApiError, adminErrorMessage, type AdminCardUserCollectionRow, type AdminCardUserResult, type AdminFunkySteerList, type AdminFunkySteerRow, type AdminNoticeList, type AdminSession, type AdminUser, type AdminUserList, type PasswordResetResult, type BalanceCardType, type CardBalanceResult, type CardBalanceRow, type CardBalanceValues } from './api';
import type { AdminRequest } from './AdminApp';
import { newPasswordError } from '../auth/passwordPolicy';
import { RARITY_LABEL, THEME_LABEL } from '../cards/presentation';
import { GOLDEN_PACK, GOLDEN_PACK_ID } from '../cards/PackWrapper';

function usePageLifetime() {
  const lifetime = useRef(0);
  useEffect(() => {
    lifetime.current += 1;
    return () => { lifetime.current += 1; };
  }, []);
  return useCallback(() => {
    const expected = lifetime.current;
    return () => lifetime.current === expected && document.visibilityState === 'visible';
  }, []);
}
function aborted(error: unknown) { return error instanceof DOMException && error.name === 'AbortError'; }

/** All app accounts, loaded once per page so admins pick instead of typing emails. */
function useAdminUserList(request: AdminRequest) {
  const [list, setList] = useState<AdminUserList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const capture = usePageLifetime();
  useEffect(() => {
    const current = capture();
    request<AdminUserList>('/users/list')
      .then(result => { if (current()) setList({ users: Array.isArray(result.users) ? result.users : [], truncated: result.truncated === true }); })
      .catch(cause => { if (current() && !aborted(cause)) setError(adminErrorMessage(cause)); });
  }, [capture, request]);
  return { list, error };
}

const USER_DATALIST_ID = 'admin-user-emails';
function AdminUserDatalist({ list }: { list: AdminUserList | null }) {
  return <datalist id={USER_DATALIST_ID}>{list?.users.map(user => <option key={user.id} value={user.email}>{user.displayName}</option>)}</datalist>;
}

function AdminUserPicker({ list, error, value, disabled, onPick }: { list: AdminUserList | null; error: string | null; value: string; disabled: boolean; onPick: (email: string) => void }) {
  const selected = list?.users.some(user => user.email === value) ? value : '';
  return <label className="field"><span className="field__label">Chọn người dùng{list ? ` (${list.users.length.toLocaleString('vi-VN')})` : ''}</span>
    <select className="input" value={selected} disabled={disabled || !list} onChange={event => { if (event.target.value) onPick(event.target.value); }}>
      <option value="">{error ? 'Không tải được danh sách' : list ? '— Chọn từ danh sách —' : 'Đang tải danh sách…'}</option>
      {list?.users.map(user => <option key={user.id} value={user.email}>{user.displayName} · {user.email}</option>)}
    </select>
    {list?.truncated && <small className="text-muted">Chỉ hiện {list.users.length.toLocaleString('vi-VN')} tài khoản đầu tiên, gõ email để tìm người khác.</small>}
  </label>;
}

export function AdminLoginPage({ request, onLogin }: { request: AdminRequest; onLogin: (session: AdminSession) => void }) {
  const [email, setEmail] = useState(ADMIN_EMAIL);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const capture = usePageLifetime();
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (email.trim().toLowerCase() !== ADMIN_EMAIL) { setError('Trang này chỉ dành cho tài khoản quản trị được cấp quyền.'); return; }
    const current = capture();
    setBusy(true); setError(null);
    try {
      const result = await request<AdminSession>('/login', { email: email.trim().toLowerCase(), password });
      if (current()) onLogin(result);
    } catch (cause) { if (current() && !aborted(cause)) setError(adminErrorMessage(cause)); }
    finally { if (current()) { setBusy(false); setPassword(''); } }
  }
  return <section className="card admin-card stack">
    <h2>Đăng nhập quản trị</h2><p className="text-muted">Phiên quản trị độc lập với tài khoản trong ứng dụng. Tải lại trang sẽ yêu cầu đăng nhập lại.</p>
    <form className="form" onSubmit={submit}>
      <label className="field"><span className="field__label">Email quản trị</span><input className="input" type="email" autoComplete="username" required value={email} disabled={busy} onChange={e => setEmail(e.target.value)} /></label>
      <label className="field"><span className="field__label">Mật khẩu</span><input className="input" type="password" autoComplete="current-password" required value={password} disabled={busy} onChange={e => setPassword(e.target.value)} /></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Đang đăng nhập…' : 'Đăng nhập quản trị'}</button>
    </form>
  </section>;
}

export function AdminUsersPage({ request }: { request: AdminRequest }) {
  const [email, setEmail] = useState('');
  const [user, setUser] = useState<AdminUser | null>(null);
  const [searched, setSearched] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [adminPassword, setAdminPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<PasswordResetResult | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const capture = usePageLifetime();
  const users = useAdminUserList(request);
  const secretRef = useRef<PasswordResetResult | null>(null);
  const discardSecret = () => { secretRef.current = null; setSecret(null); };
  useEffect(() => {
    if (!secret) return;
    const timer = window.setTimeout(() => { secretRef.current = null; setSecret(null); setNotice('Mật khẩu tạm đã hết hạn.'); }, Math.max(0, Date.parse(secret.expiresAt) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [secret]);
  useEffect(() => () => { secretRef.current = null; }, []);

  async function search(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const current = capture();
    discardSecret(); setUser(null); setConfirmed(false); setAdminPassword(''); setSearched(false); setError(null); setNotice(null); setBusy(true);
    try {
      const result = await request<{ user: AdminUser | null }>(`/users?email=${encodeURIComponent(email.trim().toLowerCase())}`);
      if (current()) { setUser(result.user); setSearched(true); }
    } catch (cause) { if (current() && !aborted(cause)) setError(adminErrorMessage(cause)); }
    finally { if (current()) setBusy(false); }
  }

  async function reset(event: FormEvent) {
    event.preventDefault();
    if (busy || !user || !confirmed || !adminPassword) return;
    const current = capture();
    const target = user;
    setBusy(true); setError(null); setNotice(null); discardSecret();
    const currentAdminPassword = adminPassword;
    setAdminPassword('');
    try {
      const result = await request<PasswordResetResult>(`/users/${encodeURIComponent(target.id)}/reset-password`, {
        expectedCredentialVersion: target.credentialVersion, currentAdminPassword,
      });
      if (!current()) return;
      // Only this response can display the secret. There is no cache or endpoint for viewing it again.
      if (!result.temporaryPassword || !Number.isFinite(Date.parse(result.expiresAt)) || Date.parse(result.expiresAt) <= Date.now()) throw new Error('Invalid reset response');
      secretRef.current = result; setSecret(result);
      setUser({ ...target, credentialVersion: result.credentialVersion, mustChangePassword: true, temporaryPasswordExpiresAt: result.expiresAt });
    } catch (cause) {
      if (!current() || aborted(cause)) return;
      // Even a 5xx/malformed response may follow a committed reset. Always require a fresh lookup + confirmation.
      setUser(null); setSearched(false);
      if (cause instanceof AdminApiError && cause.status < 500) setError(`${cause.message} Hãy tìm lại tài khoản và xác nhận trạng thái trước khi tiếp tục.`);
      else setError('Không nhận được kết quả: mật khẩu có thể đã được đặt lại. Không tự động thử lại. Hãy tìm lại đúng email, kiểm tra trạng thái rồi xác nhận một lần đặt lại mới nếu cần mật khẩu khác.');
    } finally { if (current()) { setBusy(false); setConfirmed(false); } }
  }

  async function copy() {
    const value = secretRef.current;
    if (!value || Date.parse(value.expiresAt) <= Date.now()) { discardSecret(); return; }
    const current = capture();
    try {
      await navigator.clipboard.writeText(value.temporaryPassword);
      if (current() && secretRef.current === value) setNotice('Đã sao chép. Gửi riêng cho đúng người nhận và xóa khỏi clipboard sau khi gửi.');
    } catch { if (current() && secretRef.current === value) setNotice('Không thể sao chép tự động. Bạn có thể chọn và sao chép mật khẩu đang hiển thị.'); }
  }

  return <>
    <section className="card admin-card stack"><h2>Tìm chính xác tài khoản</h2><p className="text-muted">Nhập đầy đủ email. Kiểm tra tên và email với người yêu cầu trước khi đặt lại.</p>
      <form className="form" onSubmit={search}><label className="field"><span className="field__label">Email người dùng</span><input className="input" type="email" required autoComplete="off" list={USER_DATALIST_ID} value={email} disabled={busy} onChange={e => { setEmail(e.target.value); setUser(null); setSearched(false); setConfirmed(false); setAdminPassword(''); discardSecret(); setNotice(null); }} /></label><button className="btn btn-outline" disabled={busy}>{busy ? 'Đang xử lý…' : 'Tìm tài khoản'}</button><AdminUserDatalist list={users.list} /></form>
      {searched && !user && <p role="status">Không tìm thấy tài khoản có email này.</p>}
    </section>
    {error && <p className="form-error" role="alert">{error}</p>}
    {user && <section className="card admin-card stack"><h2>{user.displayName}</h2><dl className="admin-account"><dt>Email</dt><dd>{user.email}</dd><dt>Mã tài khoản</dt><dd>{user.id}</dd><dt>Khôi phục</dt><dd>{user.mustChangePassword ? 'Đang chờ đổi mật khẩu' : 'Không có yêu cầu đổi mật khẩu'}</dd>{user.temporaryPasswordExpiresAt && <><dt>Hạn mật khẩu tạm</dt><dd>{new Date(user.temporaryPasswordExpiresAt).toLocaleString('vi-VN')}</dd></>}</dl>
      {!secret && <form className="form" onSubmit={reset}>
        <p>Đặt lại sẽ kết thúc các phiên cũ, tạo mật khẩu tạm dùng trong 24 giờ và buộc người dùng đổi trước khi vào app. PIN không bị thay đổi.</p>
        <label className="admin-confirm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={busy} required /><span>Tôi đã xác minh đúng tài khoản <strong>{user.email}</strong> và muốn đặt lại mật khẩu.</span></label>
        <label className="field"><span className="field__label">Xác nhận mật khẩu admin hiện tại</span><input className="input" type="password" autoComplete="current-password" required value={adminPassword} disabled={busy} onChange={e => setAdminPassword(e.target.value)} /></label>
        <button className="btn btn-primary" disabled={busy || !confirmed}>{busy ? 'Đang đặt lại…' : 'Xác nhận đặt lại mật khẩu'}</button>
      </form>}
    </section>}
    {secret && <section className="card admin-card admin-secret stack" aria-labelledby="temporary-secret-heading">
      <h2 id="temporary-secret-heading">Mật khẩu tạm · chỉ hiển thị lần này</h2><p>Gửi riêng cho đúng người dùng. Không gửi qua thông báo. Đóng, chuyển trang hoặc ẩn ứng dụng sẽ xóa nội dung này; không thể xem lại.</p>
      <output className="admin-secret__value" aria-label="Mật khẩu tạm">{secret.temporaryPassword}</output>
      <p className="text-sm">Hết hạn: {new Date(secret.expiresAt).toLocaleString('vi-VN')}</p>
      <div className="admin-actions"><button className="btn btn-primary" type="button" onClick={() => void copy()}>Sao chép mật khẩu</button><button className="btn btn-outline" type="button" onClick={() => { discardSecret(); setNotice('Đã xóa mật khẩu khỏi trang. Không thể xem lại.'); }}>Đã lưu riêng · đóng</button></div>
    </section>}
    {notice && <p role="status" className="text-sm">{notice}</p>}
  </>;
}

export function AdminPasswordPage({ request, onChanged }: { request: AdminRequest; onChanged: () => void }) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const capture = usePageLifetime();
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const invalid = newPasswordError(newPassword, confirmPassword);
    if (invalid) { setError(invalid); return; }
    const current = capture();
    setBusy(true); setError(null);
    try {
      await request<{ changed: true }>('/change-password', { currentPassword, newPassword, confirmPassword });
      if (current()) onChanged();
    } catch (cause) {
      if (current() && !aborted(cause)) setError(cause instanceof AdminApiError ? cause.message : 'Không nhận được kết quả; mật khẩu có thể đã đổi. Hãy đăng xuất và đăng nhập bằng mật khẩu mới trước khi thử tiếp.');
    } finally { if (current()) { setBusy(false); setCurrentPassword(''); setNewPassword(''); setConfirmPassword(''); } }
  }
  return <section className="card admin-card stack"><h2>Đổi mật khẩu admin</h2><p>Đổi thành công sẽ kết thúc phiên quản trị hiện tại. Hãy dùng mật khẩu mới để đăng nhập lại.</p>
    <form className="form" onSubmit={submit}>
      <label className="field"><span className="field__label">Mật khẩu hiện tại</span><input className="input" type="password" autoComplete="current-password" required disabled={busy} value={currentPassword} onChange={e => setCurrentPassword(e.target.value)} /></label>
      <label className="field"><span className="field__label">Mật khẩu mới</span><input className="input" type="password" autoComplete="new-password" required minLength={8} disabled={busy} value={newPassword} onChange={e => setNewPassword(e.target.value)} /></label>
      <label className="field"><span className="field__label">Xác nhận mật khẩu mới</span><input className="input" type="password" autoComplete="new-password" required minLength={8} disabled={busy} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} /></label>
      <p className="field__hint">Ít nhất 8 ký tự, tối đa 72 byte UTF-8.</p>
      {error && <p className="form-error" role="alert">{error}</p>}
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Đang đổi…' : 'Đổi mật khẩu và đăng xuất'}</button>
    </form>
  </section>;
}

type BalanceField = keyof CardBalanceValues;
type BalanceEdits = Partial<Record<BalanceField, string>>;
type BalanceFeedback = { kind: 'error' | 'status'; message: string };

const BALANCE_FIELDS: BalanceField[] = ['cost', 'attack', 'health'];
const BALANCE_FIELD_LABEL: Record<BalanceField, string> = { cost: 'Mana', attack: 'Công', health: 'Máu' };
const TYPE_LABEL: Record<BalanceCardType, string> = { minion: 'Sinh vật', spell: 'Phép', trap: 'Bẫy' };

function balanceSearch(value: string) {
  return value.trim().toLocaleLowerCase('vi').normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');
}

function differsFromSaved(value: string, current: number | undefined) {
  return value === '' || Number(value) !== current;
}

export function AdminCardBalancePage({ request }: { request: AdminRequest }) {
  const [result, setResult] = useState<CardBalanceResult | null>(null);
  const [edits, setEdits] = useState<Record<string, BalanceEdits>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [type, setType] = useState<'all' | BalanceCardType>('all');
  const [theme, setTheme] = useState('all');
  const [rarity, setRarity] = useState('all');
  const [busy, setBusy] = useState<'load' | 'save' | null>('load');
  const [needsReload, setNeedsReload] = useState(false);
  const [feedback, setFeedback] = useState<BalanceFeedback | null>(null);
  const capture = usePageLifetime();

  const load = useCallback(async (announce = false) => {
    const current = capture();
    setBusy('load');
    setFeedback(null);
    try {
      const loaded = await request<CardBalanceResult>('/cards/balance');
      if (!current()) return;
      setResult(loaded);
      setNeedsReload(false);
      if (announce) setFeedback({ kind: 'status', message: `Đã tải phiên bản ${loaded.version}.` });
    } catch (cause) {
      if (current() && !aborted(cause)) setFeedback({ kind: 'error', message: adminErrorMessage(cause) });
    } finally {
      if (current()) setBusy(null);
    }
  }, [capture, request]);
  useEffect(() => { void load(); }, [load]);

  function changeEdit(card: CardBalanceRow, field: BalanceField, value: string) {
    setEdits(previous => {
      const changes = { ...previous[card.id] };
      if (!differsFromSaved(value, card.effective[field])) delete changes[field];
      else changes[field] = value;
      return { ...previous, [card.id]: changes };
    });
    if (!needsReload) setFeedback(null);
  }

  async function save(card: CardBalanceRow, reset = false) {
    if (!result || busy || needsReload) return;
    const current = capture();
    const override = { ...card.override };
    const fields = card.type === 'minion' ? BALANCE_FIELDS : ['cost'] as const;
    if (!reset) {
      for (const field of fields) {
        const value = edits[card.id]?.[field];
        if (value === undefined || !differsFromSaved(value, card.effective[field])) continue;
        if (Number(value) === card.base[field]) delete override[field];
        else override[field] = Number(value);
      }
    }
    setBusy('save');
    setFeedback(null);
    try {
      const updated = await request<CardBalanceResult>('/cards/balance', {
        cardId: card.id,
        expectedSet: result.set,
        expectedVersion: result.version,
        override: reset || Object.keys(override).length === 0 ? null : override,
      });
      if (!current()) return;
      setResult(updated);
      setEdits(previous => ({ ...previous, [card.id]: {} }));
      setFeedback({ kind: 'status', message: reset ? `Đã khôi phục ${card.name} về mặc định.` : `Đã lưu ${card.name}.` });
    } catch (cause) {
      if (!current() || aborted(cause)) return;
      if (cause instanceof AdminApiError && cause.status === 409) {
        setNeedsReload(true);
        setFeedback({
          kind: 'error',
          message: 'Phiên bản đã thay đổi. Tải lại để đối chiếu chỉ số hiện tại với các ô bạn đang sửa.',
        });
      } else if (!(cause instanceof AdminApiError) || cause.status >= 500) {
        setNeedsReload(true);
        setFeedback({
          kind: 'error',
          message: 'Chưa xác nhận được kết quả lưu. Tải lại để kiểm tra các chỉ số đã áp dụng.',
        });
      } else setFeedback({ kind: 'error', message: adminErrorMessage(cause) });
    } finally {
      if (current()) setBusy(value => value === 'save' ? null : value);
    }
  }

  const normalized = balanceSearch(query);
  const visible = result?.cards.filter(card => (type === 'all' || card.type === type)
    && (theme === 'all' || card.theme === theme)
    && (rarity === 'all' || card.rarity === rarity)
    && balanceSearch(`${card.id} ${card.name}`).includes(normalized)) ?? [];
  const feedbackAtCard = selectedId !== null && visible.some(card => card.id === selectedId);
  const feedbackMessage = feedback && <p role={feedback.kind === 'error' ? 'alert' : 'status'} className={feedback.kind === 'error' ? 'form-error' : 'text-sm'}>{feedback.message}</p>;

  return <section className="admin-balance stack" aria-labelledby="card-balance-heading">
    <div className="admin-balance__heading">
      <div>
        <h2 id="card-balance-heading">Cân bằng Ember Duel</h2>
        <p className="text-muted">Đổi chỉ số sẽ kết thúc các trận đang mở và không tính thưởng.</p>
      </div>
      {result && <span className="admin-balance__version">Phiên bản {result.version}</span>}
    </div>
    <div className="card admin-card admin-balance__controls">
      <label className="field">
        <span className="field__label">Tìm thẻ</span>
        <input className="input" type="search" value={query} placeholder="Tên hoặc ID" onChange={event => setQuery(event.target.value)} />
      </label>
      <label className="field">
        <span className="field__label">Loại thẻ</span>
        <select className="input" value={type} onChange={event => setType(event.target.value as typeof type)}>
          <option value="all">Tất cả</option>
          {Object.entries(TYPE_LABEL).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
      </label>
      <label className="field">
        <span className="field__label">Phe</span>
        <select className="input" value={theme} onChange={event => setTheme(event.target.value)}>
          <option value="all">Tất cả</option>
          {Object.entries(THEME_LABEL).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
      </label>
      <label className="field">
        <span className="field__label">Độ hiếm</span>
        <select className="input" value={rarity} onChange={event => setRarity(event.target.value)}>
          <option value="all">Tất cả</option>
          {Object.entries(RARITY_LABEL).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
      </label>
      <button className="btn btn-outline" type="button" onClick={() => void load(true)} disabled={!!busy}>Tải lại</button>
    </div>
    {busy === 'load' && <p role="status">Đang tải danh sách thẻ…</p>}
    {!feedbackAtCard && feedbackMessage}
    {result && <p className="text-sm text-muted">{visible.length}/{result.cards.length} thẻ</p>}
    {result && visible.length === 0 && <p role="status">Không có thẻ phù hợp.</p>}
    <div className="admin-balance__list">
      {result && visible.map(card => {
        const selected = selectedId === card.id;
        const fields = card.type === 'minion' ? BALANCE_FIELDS : ['cost'] as const;
        const changed = fields.some(field => {
          const value = edits[card.id]?.[field];
          return value !== undefined && differsFromSaved(value, card.effective[field]);
        });
        return <article className="card admin-balance__row" key={card.id}>
          <button
            className="admin-balance__row-button"
            type="button"
            aria-expanded={selected}
            aria-controls={`card-balance-${card.id}`}
            onClick={() => setSelectedId(selected ? null : card.id)}
            disabled={busy === 'save'}
          >
            <span className="admin-balance__identity">
              <strong>{card.name} <code>{card.id}</code></strong>
              <span>{TYPE_LABEL[card.type]} · {RARITY_LABEL[card.rarity]} · {THEME_LABEL[card.theme]}{card.token ? ' · Token' : ''}</span>
            </span>
            <span className="admin-balance__summary">
              <strong>{card.effective.cost} mana</strong>
              {card.type === 'minion' && <span>{card.effective.attack} công · {card.effective.health} máu</span>}
              {(changed || card.override) && <span className="admin-balance__override">{changed ? 'Chưa lưu' : 'Đã chỉnh'}</span>}
            </span>
          </button>
          {selected && <form
            className="form admin-balance__editor"
            id={`card-balance-${card.id}`}
            onSubmit={event => { event.preventDefault(); if (changed) void save(card); }}
          >
            {card.text && <p className="text-sm text-muted">{card.text}</p>}
            <div className="admin-balance__fields">
              {fields.map(field => <div className="field" key={field}>
                <label className="field__label" htmlFor={`card-balance-${card.id}-${field}`}>{BALANCE_FIELD_LABEL[field]}</label>
                <input
                  id={`card-balance-${card.id}-${field}`}
                  aria-describedby={`card-balance-${card.id}-${field}-hint`}
                  className="input"
                  type="number"
                  required
                  min={result.limits[field].min}
                  max={result.limits[field].max}
                  step="1"
                  value={edits[card.id]?.[field] ?? card.effective[field] ?? ''}
                  onChange={event => changeEdit(card, field, event.target.value)}
                  disabled={!!busy}
                />
                <span className="field__hint" id={`card-balance-${card.id}-${field}-hint`}>Mặc định {card.base[field]} · Hiện tại {card.effective[field]}</span>
              </div>)}
            </div>
            {feedbackMessage}
            <div className="admin-actions">
              <button className="btn btn-primary" disabled={!!busy || needsReload || !changed}>{busy === 'save' ? 'Đang lưu…' : 'Lưu'}</button>
              {card.override && <button className="btn btn-outline" type="button" disabled={!!busy || needsReload} onClick={() => void save(card, true)}>Khôi phục mặc định</button>}
              {changed && <button className="btn btn-outline" type="button" disabled={!!busy} onClick={() => setEdits(previous => ({ ...previous, [card.id]: {} }))}>Hủy thay đổi</button>}
              {needsReload && <button className="btn btn-outline" type="button" disabled={!!busy} onClick={() => void load(true)}>Tải phiên bản mới</button>}
            </div>
          </form>}
        </article>;
      })}
    </div>
  </section>;
}

function userCardCount(row: AdminCardUserCollectionRow | undefined, level: number): number {
  return row?.byLevel[level] ?? 0;
}

export function AdminCardUserPage({ request }: { request: AdminRequest }) {
  const [email, setEmail] = useState('');
  const [data, setData] = useState<AdminCardUserResult | null>(null);
  const [catalog, setCatalog] = useState<CardBalanceResult | null>(null);
  const [ember, setEmber] = useState('');
  const [cardId, setCardId] = useState('');
  const [level, setLevel] = useState('0');
  const [count, setCount] = useState('0');
  const [packId, setPackId] = useState('');
  const [packCount, setPackCount] = useState('0');
  const [busy, setBusy] = useState<'load' | 'ember' | 'card' | 'pack' | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'status'; message: string } | null>(null);
  const capture = usePageLifetime();
  const users = useAdminUserList(request);

  const load = useCallback(async (announce = false, override?: string) => {
    const target = (override ?? email).trim().toLowerCase();
    if (!target) return;
    const current = capture();
    setBusy('load'); setFeedback(null);
    try {
      const [user, balances] = await Promise.all([
        request<AdminCardUserResult>(`/cards/users?email=${encodeURIComponent(target)}`),
        catalog ? Promise.resolve(catalog) : request<CardBalanceResult>('/cards/balance'),
      ]);
      if (!current()) return;
      const userData = { ...user, packs: Array.isArray(user.packs) ? user.packs : [] };
      setData(userData); setCatalog(balances); setEmber(String(userData.ember));
      const first = balances.cards.find(card => !card.token)?.id ?? '';
      setCardId(previous => previous || first);
      const currentCard = userData.collection.find(row => row.cardId === (cardId || first));
      setCount(String(userCardCount(currentCard, Number(level))));
      const firstPack = userData.packs[0]?.packId ?? '';
      setPackId(previous => previous || firstPack);
      const currentPack = userData.packs.find(row => row.packId === (packId || firstPack));
      setPackCount(String(currentPack?.count ?? 0));
      if (announce) setFeedback({ kind: 'status', message: 'Đã tải lại số dư và bộ sưu tập hiện tại.' });
    } catch (cause) {
      if (current() && !aborted(cause)) setFeedback({ kind: 'error', message: adminErrorMessage(cause) });
    } finally { if (current()) setBusy(null); }
  }, [capture, cardId, catalog, email, level, packId, request]);

  function selectCard(nextId: string) {
    setCardId(nextId);
    const row = data?.collection.find(item => item.cardId === nextId);
    setCount(String(userCardCount(row, Number(level))));
  }

  function selectLevel(nextLevel: string) {
    setLevel(nextLevel);
    const row = data?.collection.find(item => item.cardId === cardId);
    setCount(String(userCardCount(row, Number(nextLevel))));
  }

  function selectPack(nextPackId: string) {
    setPackId(nextPackId);
    const row = data?.packs.find(item => item.packId === nextPackId);
    setPackCount(String(row?.count ?? 0));
  }

  async function saveEmber(event: FormEvent) {
    event.preventDefault();
    if (!data || busy) return;
    const value = Number(ember);
    if (!Number.isSafeInteger(value) || value < 0 || value > ADMIN_MAX_EMBER) { setFeedback({ kind: 'error', message: `Ember phải là số nguyên từ 0 đến ${ADMIN_MAX_EMBER.toLocaleString('vi-VN')}.` }); return; }
    const current = capture(); setBusy('ember'); setFeedback(null);
    try {
      const next = await request<AdminCardUserResult>('/cards/users/ember', { email: data.user.email, expectedRevision: data.revision, ember: value });
      if (current()) { setData(next); setEmber(String(next.ember)); setFeedback({ kind: 'status', message: 'Đã cập nhật số Ember.' }); }
    } catch (cause) { if (current() && !aborted(cause)) setFeedback({ kind: 'error', message: cause instanceof AdminApiError && cause.status === 409 ? 'Dữ liệu đã thay đổi. Hãy tải lại trước khi sửa tiếp.' : adminErrorMessage(cause) }); }
    finally { if (current()) setBusy(null); }
  }

  async function saveCard(event: FormEvent) {
    event.preventDefault();
    if (!data || busy || !cardId) return;
    const value = Number(count); const cardLevel = Number(level);
    if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000 || !Number.isSafeInteger(cardLevel) || cardLevel < 0 || cardLevel > 10) { setFeedback({ kind: 'error', message: 'Số lượng hoặc cấp thẻ không hợp lệ.' }); return; }
    const current = capture(); setBusy('card'); setFeedback(null);
    try {
      const next = await request<AdminCardUserResult>('/cards/users/card', { email: data.user.email, expectedRevision: data.revision, cardId, level: cardLevel, count: value });
      if (current()) { setData(next); setFeedback({ kind: 'status', message: `Đã đặt ${value.toLocaleString('vi-VN')} bản ở cấp +${cardLevel}.` }); }
    } catch (cause) { if (current() && !aborted(cause)) setFeedback({ kind: 'error', message: cause instanceof AdminApiError && cause.status === 409 ? 'Dữ liệu đã thay đổi. Hãy tải lại trước khi sửa tiếp.' : adminErrorMessage(cause) }); }
    finally { if (current()) setBusy(null); }
  }

  async function savePack(event: FormEvent) {
    event.preventDefault();
    if (!data || busy || !packId) return;
    const value = Number(packCount);
    if (!Number.isSafeInteger(value) || value < 0 || value > 1_000_000) { setFeedback({ kind: 'error', message: 'Số lượng pack phải là số nguyên từ 0 đến 1.000.000.' }); return; }
    const current = capture(); setBusy('pack'); setFeedback(null);
    try {
      const next = await request<AdminCardUserResult>('/cards/users/pack', { email: data.user.email, expectedRevision: data.revision, packId, count: value });
      if (current()) { setData(next); setPackCount(String(next.packs.find(row => row.packId === packId)?.count ?? value)); setFeedback({ kind: 'status', message: `Đã đặt ${value.toLocaleString('vi-VN')} pack.` }); }
    } catch (cause) { if (current() && !aborted(cause)) setFeedback({ kind: 'error', message: cause instanceof AdminApiError && cause.status === 409 ? 'Dữ liệu đã thay đổi. Hãy tải lại trước khi sửa tiếp.' : adminErrorMessage(cause) }); }
    finally { if (current()) setBusy(null); }
  }

  return <section className="admin-user-tools stack" aria-labelledby="admin-user-tools-heading">
    <div><h2 id="admin-user-tools-heading">Quản lý Ember, pack và thẻ</h2><p className="text-muted">Chọn người dùng từ danh sách hoặc gõ email để xem số dư, kho pack và bộ sưu tập. Mọi thay đổi đều ghi audit và yêu cầu revision hiện tại.</p></div>
    <form className="card admin-card admin-user-tools__search" onSubmit={event => { event.preventDefault(); void load(); }}>
      <AdminUserPicker list={users.list} error={users.error} value={email.trim().toLowerCase()} disabled={busy !== null} onPick={picked => { setEmail(picked); void load(false, picked); }} />
      <label className="field"><span className="field__label">Email người dùng</span><input className="input" type="email" required list={USER_DATALIST_ID} autoComplete="off" value={email} disabled={busy !== null} onChange={event => setEmail(event.target.value)} placeholder="user@example.com" /></label>
      <button className="btn btn-primary" disabled={busy !== null}>{busy === 'load' ? 'Đang tải…' : 'Xem tài khoản'}</button>
      <AdminUserDatalist list={users.list} />
    </form>
    {feedback && <p role={feedback.kind === 'error' ? 'alert' : 'status'} className={feedback.kind === 'error' ? 'form-error' : 'text-sm'}>{feedback.message}</p>}
    {data && <>
      <section className="card admin-card stack"><div className="admin-user-tools__identity"><div><h3>{data.user.displayName}</h3><p className="text-muted">{data.user.email}</p></div><span className="admin-balance__version">Revision {data.revision}</span></div><p className="text-sm">Trạng thái Ember Duel: <strong>{data.onboarded ? 'Đã mở' : 'Chưa mở'}</strong></p>
        <form className="admin-user-tools__inline" onSubmit={saveEmber}><label className="field"><span className="field__label">Ember hiện có {data.ember.toLocaleString('vi-VN')}</span><input className="input" type="number" min="0" max={ADMIN_MAX_EMBER} step="1" required value={ember} disabled={busy !== null} onChange={event => setEmber(event.target.value)} /></label><button className="btn btn-primary" disabled={busy !== null || Number(ember) === data.ember}>{busy === 'ember' ? 'Đang lưu…' : 'Lưu Ember'}</button></form>
      </section>
      <section className="card admin-card stack"><div><h3>Điều chỉnh một cấp thẻ</h3><p className="text-muted">Giá trị mới thay thế số bản ở đúng cấp đã chọn. Các cấp khác được giữ nguyên.</p></div>
        <form className="admin-user-tools__card-form" onSubmit={saveCard}><label className="field"><span className="field__label">Thẻ</span><select className="input" value={cardId} disabled={busy !== null || !catalog} onChange={event => selectCard(event.target.value)}>{catalog?.cards.filter(card => !card.token).map(card => <option value={card.id} key={card.id}>{card.name} · {card.id}</option>)}</select></label><label className="field"><span className="field__label">Cấp</span><select className="input" value={level} disabled={busy !== null} onChange={event => selectLevel(event.target.value)}>{Array.from({ length: 11 }, (_, index) => <option value={index} key={index}>+{index}</option>)}</select></label><label className="field"><span className="field__label">Số bản mới</span><input className="input" type="number" min="0" max="1000000" step="1" required value={count} disabled={busy !== null} onChange={event => setCount(event.target.value)} /></label><button className="btn btn-primary" disabled={busy !== null || !cardId}>{busy === 'card' ? 'Đang lưu…' : 'Lưu số thẻ'}</button></form>
        <p className="text-sm text-muted">Đang sở hữu: {userCardCount(data.collection.find(row => row.cardId === cardId), Number(level)).toLocaleString('vi-VN')} bản ở cấp +{level}.</p>
      </section>
      <section className="card admin-card stack"><div><h3>Điều chỉnh số lượng pack</h3><p className="text-muted">Đặt số pack chưa mở trong kho của người dùng. Giá trị mới thay thế số lượng hiện tại.</p></div>
        <form className="admin-user-tools__pack-form" onSubmit={savePack}><label className="field"><span className="field__label">Loại pack</span><select className="input" value={packId} disabled={busy !== null || data.packs.length === 0} onChange={event => selectPack(event.target.value)}>{data.packs.map(pack => <option value={pack.packId} key={pack.packId}>{pack.name} · {pack.packId}</option>)}</select></label><label className="field"><span className="field__label">Số pack mới</span><input className="input" type="number" min="0" max="1000000" step="1" required value={packCount} disabled={busy !== null || data.packs.length === 0} onChange={event => setPackCount(event.target.value)} /></label><button className="btn btn-primary" disabled={busy !== null || !packId}>{busy === 'pack' ? 'Đang lưu…' : 'Lưu số pack'}</button></form>
        <p className="text-sm text-muted">Đang sở hữu: {(data.packs.find(row => row.packId === packId)?.count ?? 0).toLocaleString('vi-VN')} pack.</p>
      </section>
      <section className="card admin-card stack"><h3>Kho pack hiện tại</h3>{data.packs.length === 0 ? <p className="text-muted">Chưa có pack nào.</p> : <div className="admin-user-tools__packs">{data.packs.map(pack => <div key={pack.packId}><strong>{pack.name}</strong><span>{pack.packId} · {pack.count.toLocaleString('vi-VN')} pack</span></div>)}</div>}</section>
      <section className="card admin-card stack"><h3>Bộ sưu tập hiện tại</h3>{data.collection.length === 0 ? <p className="text-muted">Chưa có thẻ nào.</p> : <div className="admin-user-tools__collection">{data.collection.map(row => <div key={row.cardId}><strong>{row.name}</strong><span>{row.cardId} · {row.copies.toLocaleString('vi-VN')} bản</span><small>{row.byLevel.map((value, index) => value > 0 ? `+${index}: ${value.toLocaleString('vi-VN')}` : null).filter(Boolean).join(' · ')}</small></div>)}</div>}</section>
    </>}
  </section>;
}

export function AdminNoticePage({ request }: { request: AdminRequest }) {
  const [data, setData] = useState<AdminNoticeList | null>(null);
  const [packId, setPackId] = useState('core');
  const [packRecipientEmail, setPackRecipientEmail] = useState('');
  const [directPackId, setDirectPackId] = useState('core');
  const [directPackCount, setDirectPackCount] = useState('1');
  const [cards, setCards] = useState<CardBalanceRow[]>([]);
  const [cardSearch, setCardSearch] = useState('');
  const [cardId, setCardId] = useState('');
  const [recipientEmail, setRecipientEmail] = useState('');
  const [cardQuantity, setCardQuantity] = useState('1');
  const [cardLevel, setCardLevel] = useState('');
  const [packCount, setPackCount] = useState('1');
  const [giftTitle, setGiftTitle] = useState('Quà Ember Duel');
  const [giftBody, setGiftBody] = useState('Bạn được tặng pack từ đội ngũ Ember Duel.');
  const [announcementTitle, setAnnouncementTitle] = useState('Cập nhật Ember Duel');
  const [announcementBody, setAnnouncementBody] = useState('');
  const [banner, setBanner] = useState(true);
  const [busy, setBusy] = useState<'load' | 'gift' | 'pack-gift' | 'card-gift' | 'announcement' | 'delete' | null>('load');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const capture = usePageLifetime();
  const users = useAdminUserList(request);

  const load = useCallback(async (before?: string) => {
    const current = capture(); setBusy('load'); setError(null);
    try {
      const path = before ? `/cards/notices?before=${encodeURIComponent(before)}` : '/cards/notices';
      const next = await request<AdminNoticeList>(path);
      if (!before) { try { const balance = await request<CardBalanceResult>('/cards/balance'); if (current()) { setCards(balance.cards); setCardId(selected => selected || balance.cards[0]?.id || ''); } } catch { /* Card list may be unavailable while gifting is disabled. */ } }
      if (!current()) return;
      setData(previous => before && previous ? { ...next, notices: [...previous.notices, ...next.notices] } : next);
      const availablePackIds = new Set([...next.packs.map(pack => pack.id), GOLDEN_PACK_ID]);
      setPackId(selected => availablePackIds.has(selected) ? selected : (next.packs[0]?.id ?? GOLDEN_PACK_ID));
      setDirectPackId(selected => availablePackIds.has(selected) ? selected : (next.packs[0]?.id ?? GOLDEN_PACK_ID));
    }
    catch (cause) { if (current() && !aborted(cause)) setError(adminErrorMessage(cause)); }
    finally { if (current()) setBusy(null); }
  }, [capture, request]);
  useEffect(() => { void load(); }, [load]);

  async function submitGift(event: FormEvent) {
    event.preventDefault(); if (busy) return;
    const current = capture(); setBusy('gift'); setError(null); setFeedback(null);
    try { await request('/cards/notices/gift', { packId, packCount: Number(packCount), title: giftTitle, body: giftBody }); if (current()) { setFeedback('Đã tạo quà pack cho toàn server.'); await load(); } }
    catch (cause) { if (current() && !aborted(cause)) setError(adminErrorMessage(cause)); }
    finally { if (current()) setBusy(null); }
  }

  async function submitPackGift(event: FormEvent) {
    event.preventDefault(); if (busy || !packRecipientEmail.trim()) return;
    const current = capture(); setBusy('pack-gift'); setError(null); setFeedback(null);
    const body = { email: packRecipientEmail.trim(), packId: directPackId, count: Number(directPackCount), operationId: crypto.randomUUID() };
    try {
      await request('/cards/pack-gift', body);
      if (current()) { setFeedback(`Đã tặng ${body.count} pack cho ${body.email}.`); setPackRecipientEmail(''); }
    } catch (cause) { if (current() && !aborted(cause)) setError(adminErrorMessage(cause)); }
    finally { if (current()) setBusy(null); }
  }

  async function submitCardGift(event: FormEvent) {
    event.preventDefault(); if (busy || !recipientEmail.trim() || !cardId) return;
    const current = capture(); setBusy('card-gift'); setError(null); setFeedback(null);
    try {
      const body: { email: string; cardId: string; count: number; level: number; operationId: string } = {
        email: recipientEmail.trim(), cardId, count: Number(cardQuantity), level: cardLevel.trim() ? Number(cardLevel) : 0, operationId: crypto.randomUUID(),
      };
      await request('/cards/gift', body);
      if (current()) { setFeedback(`Đã tặng ${body.count} lá bài cho ${body.email}.`); setRecipientEmail(''); }
    } catch (cause) { if (current() && !aborted(cause)) setError(adminErrorMessage(cause)); }
    finally { if (current()) setBusy(null); }
  }

  async function submitAnnouncement(event: FormEvent) {
    event.preventDefault(); if (busy) return;
    const current = capture(); setBusy('announcement'); setError(null); setFeedback(null);
    try { await request('/cards/notices/announcement', { title: announcementTitle, body: announcementBody, banner }); if (current()) { setFeedback('Đã gửi thông báo cho toàn server.'); setAnnouncementBody(''); await load(); } }
    catch (cause) { if (current() && !aborted(cause)) setError(adminErrorMessage(cause)); }
    finally { if (current()) setBusy(null); }
  }

  async function deleteNotice(item: AdminNoticeList['notices'][number]) {
    if (busy) return;
    const message = `Xóa “${item.title}” khỏi toàn server?`;
    const giftHint = ' Người chơi sẽ không thể nhận thêm quà từ thông báo này.';
    if (!window.confirm(item.kind === 'gift' ? message + giftHint : message)) return;
    const current = capture();
    setBusy('delete');
    setError(null);
    setFeedback(null);
    try {
      await request(`/cards/notices/${encodeURIComponent(item.id)}`, undefined, 'DELETE');
      if (!current()) return;
      setData(previous => previous && { ...previous, notices: previous.notices.filter(notice => notice.id !== item.id) });
      setFeedback(`Đã xóa “${item.title}”.`);
    } catch (cause) {
      if (current() && !aborted(cause)) setError(adminErrorMessage(cause));
    } finally {
      if (current()) setBusy(null);
    }
  }

  function changeCardSearch(value: string) {
    setCardSearch(value);
    const normalized = value.toLowerCase();
    const first = cards.find(card => !card.token && `${card.id} ${card.name}`.toLowerCase().includes(normalized));
    setCardId(current => first ? (cards.some(card => card.id === current && !card.token && `${card.id} ${card.name}`.toLowerCase().includes(normalized)) ? current : first.id) : '');
  }

  const giftCards = cards.filter(card => !card.token && `${card.id} ${card.name}`.toLowerCase().includes(cardSearch.toLowerCase()));
  const giftPacks = [...(data?.packs ?? []), { id: GOLDEN_PACK_ID, name: GOLDEN_PACK.name }]
    .filter((pack, index, packs) => packs.findIndex(item => item.id === pack.id) === index);

  return <section className="admin-notices">
    <div className="admin-balance__heading"><div><p className="text-sm text-muted">Ember Duel</p><h2>Tặng quà & thông báo</h2></div><button className="btn btn-outline" type="button" onClick={() => void load()} disabled={!!busy}>Tải lại</button></div>
    <p className="text-muted">Mỗi thông báo áp dụng cho toàn bộ người chơi. Pack chỉ cộng vào kho sau khi người chơi bấm nhận trong chuông.</p>
    {error && <p className="form-error" role="alert">{error}</p>}
    {feedback && <p className="form-feedback" role="status">{feedback}</p>}
    <div className="admin-notices__grid">
      <AdminUserDatalist list={users.list} />
      <form className="card admin-card form" onSubmit={submitGift}>
        <h3>Tặng pack toàn server</h3>
        <label className="field"><span className="field__label">Loại pack</span><select className="input" value={packId} disabled={!!busy} onChange={event => setPackId(event.target.value)}>{giftPacks.map(pack => <option key={pack.id} value={pack.id}>{pack.name}</option>)}</select></label>
        <label className="field"><span className="field__label">Số pack mỗi người</span><input className="input" type="number" min="1" max="100" step="1" value={packCount} disabled={!!busy} onChange={event => setPackCount(event.target.value)} /></label>
        <label className="field"><span className="field__label">Tiêu đề</span><input className="input" maxLength={120} value={giftTitle} disabled={!!busy} onChange={event => setGiftTitle(event.target.value)} /></label>
        <label className="field"><span className="field__label">Nội dung</span><textarea className="input" maxLength={500} rows={3} value={giftBody} disabled={!!busy} onChange={event => setGiftBody(event.target.value)} /></label>
        <button className="btn btn-primary" disabled={busy !== null}>{busy === 'gift' ? 'Đang tạo…' : 'Tặng pack cho mọi người'}</button>
      </form>
      <form className="card admin-card form" onSubmit={submitPackGift}>
        <h3>Tặng pack cho tài khoản</h3>
        <label className="field"><span className="field__label">Email người nhận pack</span><input className="input" type="email" required autoComplete="off" list={USER_DATALIST_ID} value={packRecipientEmail} disabled={!!busy} onChange={event => setPackRecipientEmail(event.target.value)} /></label>
        <label className="field"><span className="field__label">Loại pack tặng riêng</span><select className="input" required value={directPackId} disabled={!!busy || giftPacks.length === 0} onChange={event => setDirectPackId(event.target.value)}>{giftPacks.map(pack => <option key={pack.id} value={pack.id}>{pack.name}</option>)}</select></label>
        <label className="field"><span className="field__label">Số pack tặng</span><input className="input" type="number" min="1" max="100" step="1" required value={directPackCount} disabled={!!busy} onChange={event => setDirectPackCount(event.target.value)} /></label>
        <button className="btn btn-primary" disabled={busy !== null || !packRecipientEmail.trim() || giftPacks.length === 0}>{busy === 'pack-gift' ? 'Đang tặng…' : 'Tặng pack'}</button>
      </form>
      <form className="card admin-card form" onSubmit={submitCardGift}>
        <h3>Tặng lá bài cho tài khoản</h3>
        <label className="field"><span className="field__label">Email người nhận</span><input className="input" type="email" required autoComplete="off" list={USER_DATALIST_ID} value={recipientEmail} disabled={!!busy} onChange={event => setRecipientEmail(event.target.value)} /></label>
        <label className="field"><span className="field__label">Tìm lá bài</span><input className="input" type="search" value={cardSearch} disabled={!!busy} onChange={event => changeCardSearch(event.target.value)} /></label>
        <label className="field"><span className="field__label">Lá bài</span><select className="input" required value={cardId} disabled={!!busy || giftCards.length === 0} onChange={event => setCardId(event.target.value)}>{giftCards.map(card => <option key={card.id} value={card.id}>{card.name} ({card.id})</option>)}</select></label>
        <label className="field"><span className="field__label">Số lượng</span><input className="input" type="number" min="1" max="100" step="1" required value={cardQuantity} disabled={!!busy} onChange={event => setCardQuantity(event.target.value)} /></label>
        <label className="field"><span className="field__label">Cấp độ (tùy chọn)</span><input className="input" type="number" min="0" max="10" step="1" value={cardLevel} disabled={!!busy} onChange={event => setCardLevel(event.target.value)} /></label>
        <button className="btn btn-primary" disabled={busy !== null || !cardId || giftCards.length === 0}>{busy === 'card-gift' ? 'Đang tặng…' : 'Tặng lá bài'}</button>
      </form>
      <form className="card admin-card form" onSubmit={submitAnnouncement}>
        <h3>Thông báo toàn server</h3>
        <label className="field"><span className="field__label">Tiêu đề</span><input className="input" maxLength={120} required value={announcementTitle} disabled={!!busy} onChange={event => setAnnouncementTitle(event.target.value)} /></label>
        <label className="field"><span className="field__label">Nội dung</span><textarea className="input" maxLength={500} rows={5} required value={announcementBody} disabled={!!busy} onChange={event => setAnnouncementBody(event.target.value)} /></label>
        <label className="admin-confirm"><input type="checkbox" checked={banner} disabled={!!busy} onChange={event => setBanner(event.target.checked)} /><span>Hiện trên banner trang chủ</span></label>
        <button className="btn btn-primary" disabled={busy !== null || !announcementBody.trim()}>{busy === 'announcement' ? 'Đang gửi…' : 'Gửi thông báo'}</button>
      </form>
    </div>
    <section className="card admin-card stack">
      <h3>Lịch sử gần đây</h3>
      {busy === 'load' && <p role="status">Đang tải…</p>}
      {data?.notices.length === 0 && !data.nextCursor && !busy && <p className="text-sm text-muted">Chưa có thông báo.</p>}
      {data?.notices.map(item => <article className="admin-notice-row" key={item.id}>
        <span aria-hidden="true">{item.kind === 'gift' ? '🎁' : '📣'}</span>
        <div>
          <strong>{item.title}</strong>
          <p>{item.body}</p>
          <small>
            {item.kind === 'gift' && `${item.packCount} pack · ${item.packId} · `}
            {item.banner && 'Có trên banner · '}
            Hết hạn {new Date(item.expiresAt).toLocaleDateString('vi-VN')}
          </small>
        </div>
        <button type="button" className="btn btn-outline btn-sm" aria-label={`Xóa ${item.title}`}
          disabled={!!busy} onClick={() => void deleteNotice(item)}>Xóa</button>
      </article>)}
      {data?.nextCursor && <button type="button" className="btn btn-outline btn-sm" disabled={!!busy}
        onClick={() => void load(data.nextCursor!)}>Xem thêm</button>}
    </section>
  </section>;
}

const STEER_STATUS: Record<AdminFunkySteerRow['status'], string> = { running: 'Đang né', done: 'Đủ vòng', stopped: 'Đã dừng' };

/** The Funky Ember wheel avoids one player for their next rounds (backend/src/services/opsFunkySteer.service.ts). */
export function AdminFunkySteerPage({ request }: { request: AdminRequest }) {
  const [data, setData] = useState<AdminFunkySteerList | null>(null);
  const [email, setEmail] = useState('');
  const [rounds, setRounds] = useState('');
  const [busy, setBusy] = useState<'load' | 'set' | 'stop' | null>('load');
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'status'; message: string } | null>(null);
  const capture = usePageLifetime();
  const users = useAdminUserList(request);

  /** Every call answers with the whole list; a change also says what it did. */
  const run = useCallback(async (step: 'load' | 'set' | 'stop', body?: { email: string; rounds?: number }) => {
    const current = capture();
    setBusy(step);
    setFeedback(null);
    try {
      const next = await request<AdminFunkySteerList>(step === 'stop' ? '/cards/funky-steers/stop' : '/cards/funky-steers', body);
      if (!current()) return;
      setData(next);
      if (step === 'set') setEmail('');
      const row = body && next.steers.find(item => item.player?.email === body.email);
      if (!row?.player) return;
      const name = row.player.displayName;
      const message = step === 'set' ? `Đã chỉ định ${name}: né trong ${row.rounds} vòng tới mà người này có đặt cược, tính từ vòng mở sau lúc này.`
        : row.status === 'done' ? `${name} đã đi đủ ${row.rounds} vòng trước khi bạn bấm dừng.` : `Đã dừng né ${name}.`;
      setFeedback({ kind: 'status', message });
    } catch (cause) {
      if (!current() || aborted(cause)) return;
      // A change whose answer was lost may still have been saved.
      const unknown = step !== 'load' && (!(cause instanceof AdminApiError) || cause.status >= 500);
      setFeedback({ kind: 'error', message: unknown ? 'Chưa xác nhận được kết quả. Bấm Tải lại để xem danh sách hiện tại.' : adminErrorMessage(cause) });
    } finally {
      if (current()) setBusy(null);
    }
  }, [capture, request]);
  useEffect(() => { void run('load'); }, [run]);

  const target = email.trim().toLowerCase();
  const running = data?.steers.find(row => row.status === 'running' && row.player?.email === target);
  const limits = data?.limits;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !target) return;
    void run('set', { email: target, ...(rounds && { rounds: Number(rounds) }) });
  }

  return <section className="admin-user-tools stack" aria-labelledby="funky-steer-heading">
    <div className="admin-balance__heading">
      <h2 id="funky-steer-heading">Né cửa Funky Ember</h2>
      <button className="btn btn-outline" type="button" disabled={busy !== null} onClick={() => void run('load')}>Tải lại</button>
    </div>
    <p className="text-muted">Trong những vòng tới mà người được chỉ định có đặt cược, bánh xe không dừng ở ô họ đặt. Nếu họ đặt cả 17 ô thì ra ô trả họ ít nhất.</p>
    <form className="card admin-card form" onSubmit={submit}>
      <AdminUserPicker list={users.list} error={users.error} value={target} disabled={busy !== null} onPick={setEmail} />
      <label className="field"><span className="field__label">Email người dùng</span><input className="input" type="email" required autoComplete="off" list={USER_DATALIST_ID} value={email} disabled={busy !== null} onChange={event => setEmail(event.target.value)} /></label>
      <AdminUserDatalist list={users.list} />
      <label className="field"><span className="field__label">Số vòng né</span>
        <select className="input" value={rounds} disabled={busy !== null || !limits} onChange={event => setRounds(event.target.value)}>
          <option value="">Ngẫu nhiên{limits && ` từ ${limits.min} đến ${limits.max} vòng`}</option>
          {limits && Array.from({ length: limits.max - limits.min + 1 }, (_, index) => limits.min + index).map(count => <option value={count} key={count}>{count} vòng</option>)}
        </select>
      </label>
      {running && <p className="field__hint">Người này đang bị né, đã qua {running.played}/{running.rounds} vòng. Chỉ định lại sẽ đếm lại từ đầu.</p>}
      <button className="btn btn-primary" disabled={busy !== null || !data}>{busy === 'set' ? 'Đang lưu…' : running ? 'Đếm lại từ đầu' : 'Bắt đầu né'}</button>
      <p className="field__hint">Người khác chơi cùng vòng cũng nhận kết quả đã đổi. Mục Kiểm chứng của vòng đó ghi rõ người vận hành đã đổi ô dừng.</p>
    </form>
    {feedback && <p role={feedback.kind === 'error' ? 'alert' : 'status'} className={feedback.kind === 'error' ? 'form-error' : 'text-sm'}>{feedback.message}</p>}
    <section className="card admin-card stack">
      <h3>Đã chỉ định</h3>
      {busy === 'load' && <p role="status">Đang tải…</p>}
      {data?.steers.length === 0 && <p className="text-sm text-muted">Chưa chỉ định ai.</p>}
      {data?.steers.map(row => <article className="admin-steer-row" key={row.player?.id ?? row.createdAt}>
        <div>
          <strong>{row.player?.displayName ?? 'Tài khoản đã xóa'}</strong> <span className="admin-balance__version">{STEER_STATUS[row.status]}</span>
          <p>{row.player?.email}</p>
          <p>Đã qua {row.played}/{row.rounds} vòng · chỉ định lúc {new Date(row.createdAt).toLocaleString('vi-VN')}</p>
          <p>Cược {row.staked.toLocaleString('vi-VN')} · trả {row.paid.toLocaleString('vi-VN')} · thu về <strong>{(row.staked - row.paid).toLocaleString('vi-VN')} Ember</strong></p>
        </div>
        {row.player && row.status === 'running' && <button className="btn btn-outline" type="button" aria-label={`Dừng né ${row.player.displayName}`}
          disabled={busy !== null} onClick={() => void run('stop', { email: row.player!.email })}>Dừng né</button>}
      </article>)}
    </section>
  </section>;
}
