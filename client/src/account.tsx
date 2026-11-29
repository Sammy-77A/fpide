import { useEffect, useRef, useState } from 'preact/hooks';
import { getAccount, pollBalanceSignIn, signOutBalance, startBalanceSignIn, type Account } from './api';

const n = (v: number | null) => (v === null ? '—' : v.toLocaleString('en-US'));
const usd = (v: number | null) => (v === null ? '—' : '$' + v.toFixed(2));

const refill = (iso: string | null) => {
  if (!iso) return null;
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return null;
  const hours = Math.round((when.getTime() - Date.now()) / 3.6e6);
  return hours > 0 ? `in ${hours}h` : 'at the next reset';
};

type Link = { userCode: string; url: string; interval: number };

type Props = { onToast?: (text: string, kind?: 'ok' | 'info' | 'err') => void };

/** Account chip in the header, with a chevron that opens the credit breakdown. */
export function AccountChip({ onToast }: Props) {
  const [account, setAccount] = useState<Account | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [link, setLink] = useState<Link | null>(null);
  const [linking, setLinking] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const pollTimer = useRef<number | null>(null);

  const load = (refresh = false) => {
    setLoading(true);
    getAccount(refresh)
      .then(setAccount)
      .catch(() => setAccount(null))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    const t = setInterval(() => load(), 120_000);
    return () => {
      clearInterval(t);
      if (pollTimer.current) clearInterval(pollTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const beginLink = async () => {
    setLinking(true);
    try {
      const started = await startBalanceSignIn();
      setLink({ userCode: started.userCode, url: started.url, interval: started.interval });
      window.open(started.url, '_blank', 'noopener');
      const tick = async () => {
        try {
          const r = await pollBalanceSignIn();
          if (r.done) {
            if (pollTimer.current) clearInterval(pollTimer.current);
            pollTimer.current = null;
            setLink(null);
            setLinking(false);
            setAccount(r.account ?? null);
            onToast?.('Account linked — balance is live');
          }
        } catch (e: any) {
          if (pollTimer.current) clearInterval(pollTimer.current);
          pollTimer.current = null;
          setLink(null);
          setLinking(false);
          onToast?.(String(e?.message ?? e), 'err');
        }
      };
      pollTimer.current = window.setInterval(tick, Math.max(4, started.interval) * 1000);
      setTimeout(tick, 1500);
    } catch (e: any) {
      setLinking(false);
      onToast?.('Could not start the sign-in: ' + String(e?.message ?? e), 'err');
    }
  };

  const unlink = async () => {
    try {
      await signOutBalance();
      setAccount(null);
      load(true);
      onToast?.('Balance sign-in removed', 'info');
    } catch (e: any) {
      onToast?.(String(e?.message ?? e), 'err');
    }
  };

  const label = account?.signedIn ? account.handle ?? 'account' : account?.balanceLinked ? 'link expired' : 'free-pi account';
  const initial = (account?.handle ?? 'FP').replace(/[^a-z0-9]/gi, '').slice(0, 2).toUpperCase() || 'FP';

  return (
    <div class="account" ref={box}>
      <button
        class={'account-btn' + (open ? ' open' : '')}
        title="Account and credits"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) load(true);
        }}
      >
        <span class={'avatar' + (account?.signedIn ? ' on' : '')}>{initial}</span>
        <span class="account-name">{label}</span>
        <span class="chev">{open ? '▴' : '▾'}</span>
      </button>

      {open && (
        <div class="account-pop">
          {account?.signedIn ? (
            <>
              <div class="pop-head">
                <strong>{account.handle ?? 'account'}</strong>
                <span class="dim">{account.tier ?? ''}</span>
              </div>
              <div class="pop-row">
                <span>Free credits left today</span>
                <b>
                  {n(account.remainingToday)} <span class="dim">/ {n(account.allowanceCredits)}</span>
                </b>
              </div>
              <div class="pop-row">
                <span>Bonus wallet</span>
                <b>{n(account.bonusWallet)}</b>
              </div>
              <div class="pop-row">
                <span>Purchased credits</span>
                <b>{n(account.purchased)}</b>
              </div>
              <div class="pop-row">
                <span>Premium credits</span>
                <b>
                  {n(account.premium)}
                  {account.premiumGifted ? <span class="dim"> · {n(account.premiumGifted)} gifted</span> : null}
                </b>
              </div>
              <div class="pop-row">
                <span>Spend today</span>
                <b>
                  {(((account.capUsdToday ?? 0) - (account.remainingUsdToday ?? 0)) || 0).toFixed(3)}
                  <span class="dim"> / {usd(account.capUsdToday)}</span>
                </b>
              </div>
              {refill(account.refillAt) && (
                <div class="pop-row">
                  <span>Allowance refills</span>
                  <b>{refill(account.refillAt)}</b>
                </div>
              )}
              <div class="pop-row">
                <span>Requests today</span>
                <b>{n(account.requestsToday)}</b>
              </div>
              <div class="pop-actions">
                <a class="pop-link" href={account.dashboardUrl} target="_blank" rel="noreferrer">
                  Dashboard ↗
                </a>
                {account.buyUrl && (
                  <a class="pop-link" href={account.buyUrl} target="_blank" rel="noreferrer">
                    Buy credits ↗
                  </a>
                )}
                <button class="btn ghost small" onClick={() => load(true)} disabled={loading}>
                  {loading ? '…' : 'Refresh'}
                </button>
              </div>
              <div class="pop-foot">
                <button class="link-btn" onClick={unlink}>
                  Unlink this balance sign-in
                </button>
              </div>
            </>
          ) : (
            <>
              <div class="pop-head">
                <strong>Balance not linked</strong>
                <span class="dim">free-pi account</span>
              </div>
              <p class="pop-note">
                Model calls are paid for by the <b>FreePi bar</b> under the composer — that sign-in is separate and stays
                in your browser. Linking your account once is what lets this menu show the numbers; it is remembered on
                this machine.
              </p>
              {link ? (
                <div class="link-box">
                  <div class="link-row">
                    <span>Code</span>
                    <b class="link-code">{link.userCode}</b>
                  </div>
                  <a class="pop-link" href={link.url} target="_blank" rel="noreferrer">
                    Open github.com/login/device ↗
                  </a>
                  <div class="link-wait">Waiting for approval…</div>
                </div>
              ) : (
                <button class="btn link-start" disabled={linking} onClick={beginLink}>
                  {linking ? 'Starting…' : 'Link account to show balance'}
                </button>
              )}
              <div class="pop-foot">
                <a class="pop-link" href="https://freepi.ai/terms" target="_blank" rel="noreferrer">
                  By linking you agree to free-pi's terms ↗
                </a>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
