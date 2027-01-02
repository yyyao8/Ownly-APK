import { BillsPage,useLink } from "./BillsPage";
import { due,type Command } from "./bills";
import { Menu, Repeat2 } from "lucide-react";
import { Center, Feedback, SwipeRow, useHidden, cancel } from "./Actions";
import { Transfers } from "./Transfers";
import { cancelManualLogin } from "./Login";
import { MigrationPrompt, ProfileAccount, SyncCard, SyncPanel, useBook } from "./Sync";
import { bundledPair, isBeta, compareBeta, normalTest, refreshPair, type Release } from "./packageChannels";
import { requestRelease } from "./releaseRequest";
import { useMonthPlaceholder } from "./monthPlaceholder";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  UserRound, Layers, ArrowRightLeft,
  Banknote,
  Bell,
  Bus,
  CalendarDays,
  CalendarPlus,
  ChartColumn,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleEllipsis,
  CircleUserRound,
  Clock,
  CreditCard,
  Crown,
  Database,
  Eye,
  EyeOff,
  Gamepad2,
  Gift,
  HeartPulse,
  House,
  Info,
  Landmark,
  LayoutDashboard,
  LayoutGrid,
  MessageCircle,
  NotebookPen,
  Pencil,
  PiggyBank,
  Plus,
  ReceiptText,
  Save,
  Settings2,
  RefreshCw,
  Download,
  Scale,
  SlidersHorizontal,
  ShoppingBag,
  Tags,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
  UtensilsCrossed,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { startAccountDrag } from "./accountDrag";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import { api, widget, type ApiResponse } from "./api";

type AppUpdaterPlugin = {
  getChannel(): Promise<{ channel: "official" | "test"; version?: string }>;
  downloadApk(options: { url: string }): Promise<{ bytes: number }>;
  installApk(): Promise<void>;
  addListener(eventName: "downloadProgress", listener: (event: { received: number; total: number; percent: number }) => void): Promise<PluginListenerHandle>;
};
const appUpdater = registerPlugin<AppUpdaterPlugin>("AppUpdater");

// Server-side input limits for the edit forms (the fields record of an
// upsertFinanceRows row: strings capped at 200 chars, etc.), spread onto
// every form input so page and server can't disagree.
const FIELDS = { upsertFinanceRows: { rows: { fields: { maxLength: 200 } } } };
const APP_VERSION = "1.1.1.3";
let confirmedPair = bundledPair;

const backDismissals: Array<{ id: symbol; dismiss: () => void }> = [];
function useBackDismiss(active: boolean, dismiss: () => void) {
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;
  useEffect(() => {
    if (!active) return;
    const entry = { id: Symbol("back-dismiss"), dismiss: () => dismissRef.current() };
    backDismissals.push(entry);
    return () => {
      const index = backDismissals.findIndex((item) => item.id === entry.id);
      if (index >= 0) backDismissals.splice(index, 1);
    };
  }, [active]);
}

type Snapshot = NonNullable<ApiResponse<typeof api, "getSnapshot">["snapshot"]>;
type InstallmentItem = Snapshot["installments"]["items"][number];
type SubscriptionItem = NonNullable<Snapshot["subscriptions"]>[number];
type SalaryMonth = NonNullable<Snapshot["salary"]>[number];
type RecordItem = NonNullable<Snapshot["records"]>[number];
type AccountItem = NonNullable<Snapshot["accounts"]>[number];
type GoalItem = NonNullable<Snapshot["goals"]>[number];
type DepositTranche = Snapshot["deposits"]["tranches"][number];

const ACCOUNT_COLORS = ["#1d5c4d", "#d97706", "#3e7cb1", "#c0563f", "#8a6d3b", "#6b7f5e", "#b04a6e", "#94705a"];

function fmt(n: number): string {
  const abs = Math.abs(n).toLocaleString("zh-CN", {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  // 负数如实显示，负号在 ¥ 前面（−¥9,475.68）。
  return n < 0 ? `−¥${abs}` : `¥${abs}`;
}

function pct(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.min(100, Math.max(0, (part / whole) * 100));
}

// --- 自定义存钱地（账户） -------------------------------------------
// 余额在服务端算好（起始余额 + 起始日期起的流水，含转账两边），
// 这里只挑没删的、按顺序排好给各处用。删掉的账户还留在
// snapshot.accounts 里，历史流水靠 id 还能显示它的名字。
function activeAccounts(snapshot: Snapshot): AccountItem[] {
  return (snapshot.accounts ?? [])
    .filter((a) => !a.archived)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
}

function accountColor(account: AccountItem, index: number): string {
  return account.color ?? ACCOUNT_COLORS[index % ACCOUNT_COLORS.length] ?? "#999";
}

function accountBalance(account: AccountItem): number {
  return account.balance ?? account.openingBalance ?? 0;
}

function accountNameById(snapshot: Snapshot, id: string | null | undefined): string | null {
  if (!id) return null;
  return (snapshot.accounts ?? []).find((a) => a.id === id)?.name ?? null;
}

function defaultAccount(snapshot: Snapshot, type: "支出" | "收入"): AccountItem | null {
  const list = activeAccounts(snapshot);
  return (
    list.find((a) => (type === "支出" ? a.isDefaultExpense : a.isDefaultIncome)) ??
    list[0] ??
    null
  );
}

// --- Editing: account and ledger changes are saved locally -------------

type EditTable =
  | "accounts"
  | "asset_records"
  | "installment_details"
  | "deposits"
  | "goals"
  | "allocations"
  | "salaries"
  | "subscriptions"
  | "records";

type EditRow = {
  table: EditTable;
  id: string;
  fields: Record<string, string | number | null>;
};

function useFinanceEdit(onDone: (message: string) => void) {
  const {api} = useBook();
  const queryClient = useQueryClient();
  return useMutation({
    networkMode:"always",
    mutationFn: async (input: EditRow[]|{rows:EditRow[];command?:Command}) => await api.upsertFinanceRows(Array.isArray(input)?{rows:input}:input),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["finance-snapshot"] });
      onDone(res.message);
    },
    onError: (error) =>
      onDone(error instanceof Error ? error.message : "保存失败，稍后再试"),
  });
}

function parseAmount(text: string): number | null {
  const cleaned = text.trim().replace(/[,，¥\s]/g, "");
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

function EditButton({
  label,
  onClick,
  icon = "pencil",
  popupOpen,
}: {
  label: string;
  onClick: () => void;
  icon?: "pencil" | "plus";
  // Set when the button opens a bottom-sheet dialog.
  popupOpen?: boolean;
}) {
  const Icon = icon === "plus" ? Plus : Pencil;
  return (
    <button
      type="button"
      aria-label={label}
      aria-haspopup={popupOpen !== undefined ? "dialog" : undefined}
      aria-expanded={popupOpen}
      onClick={onClick}
      className="flex shrink-0 items-center gap-1 rounded-full border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--dim)]"
    >
      <Icon size={13} aria-hidden />
      {icon === "plus" ? "新增" : "编辑"}
    </button>
  );
}

function FormField({
  label,
  value,
  onChange,
  placeholder,
  inputMode,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  inputMode?: "decimal" | "numeric" | "text";
  type?: string;
}) {
  return (
    <label className="block">
      <span className="text-xs text-[var(--dim)]">{label}</span>
      <input
        {...FIELDS.upsertFinanceRows.rows.fields}
        aria-label={label}
        type={type}
        inputMode={inputMode}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-[var(--border)] bg-white/70 px-3 py-2 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]"
      />
    </label>
  );
}

function SaveCancel({
  saving,
  onSave,
  onCancel,
  saveLabel = "保存到数据库",
}: {
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
  saveLabel?: string;
}) {
  return (
    <div className="mt-4 flex gap-2">
      <button
        type="button"
        aria-label={saveLabel}
        disabled={saving}
        onClick={onSave}
        className="flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        <Check size={15} aria-hidden />
        {saving ? "保存中…" : saveLabel}
      </button>
      <button
        type="button"
        aria-label="取消编辑"
        disabled={saving}
        onClick={onCancel}
        className="flex items-center gap-1.5 rounded-full border border-[var(--border)] px-4 py-2 text-sm text-[var(--dim)] disabled:opacity-50"
      >
        <X size={15} aria-hidden />
        取消
      </button>
    </div>
  );
}

function EditNote({ text }: { text: string | null }) {
  if (!text) return null;
  return (
    <p className="mt-3 text-xs text-[var(--accent)]" role="status">
      {text}
    </p>
  );
}

// --- Bottom-sheet dialogs ---------------------------------------------
// Every 新增/编辑 form （记一笔、工资、资产余额、应急金/旅游金） opens in
// the same bottom sheet: translucent backdrop + liquid-glass panel
// sliding up from the bottom. Tapping the backdrop, the close button
// or pressing Esc dismisses without saving; while a save is in flight
// dismissal is ignored so a write can't be abandoned mid-flight.

function useBottomSheet<T>() {
  // sheet 非空时弹窗在场（含滑出动画期间）；nonce 让旧表单保存成功后
  // 的 onClose 不会误关后来新打开的弹窗，也用作 key 让表单每次打开
  // 都重新挂载、按最新数据初始化。
  const [sheet, setSheet] = useState<{ payload: T; nonce: number } | null>(null);
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const nonceRef = useRef(0);
  const closeTimer = useRef<number | null>(null);
  const open = (payload: T) => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    nonceRef.current += 1;
    setClosing(false);
    setBusy(false);
    setSheet({ payload, nonce: nonceRef.current });
  };
  const close = (nonce?: number) => {
    if (!sheet || closing) return;
    if (nonce !== undefined && nonce !== sheet.nonce) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setSheet(null);
      setBusy(false);
      return;
    }
    setClosing(true);
    closeTimer.current = window.setTimeout(() => {
      setSheet(null);
      setClosing(false);
      setBusy(false);
    }, 260);
  };
  useBackDismiss(Boolean(sheet), () => {
    if (!busy) close();
  });
  // 弹窗在场时锁住页面滚动，Esc 关闭（保存中除外）。
  useEffect(() => {
    if (!sheet) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
    // close reads the current sheet state; rebind when it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheet, busy, closing]);
  return { sheet, closing, busy, setBusy, open, close };
}

// 气泡框（收入统计选时间、记账选日期共用，2026-12-22）：展开时
// 以小三角那个点为原点弹性放大，像被吐出来；收起时先微微一胀、
// 再往三角点缩小吸回去，动画播完才卸载。mounted 含收起动画期间，
// expanded 只算真正展开时（aria / 小箭头旋转用它）；收起途中再点
// 开关直接重新吐出来。减少动态效果时收起不播动画、立刻卸载。
function useBubble() {
  const [mounted, setMounted] = useState(false);
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef<number | null>(null);
  const open = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    setClosing(false);
    setMounted(true);
  };
  const close = () => {
    if (!mounted || closing) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setMounted(false);
      return;
    }
    setClosing(true);
    closeTimer.current = window.setTimeout(() => {
      setMounted(false);
      setClosing(false);
    }, 260);
  };
  const toggle = () => {
    if (mounted && !closing) close();
    else open();
  };
  useBackDismiss(mounted, close);
  useEffect(
    () => () => {
      if (closeTimer.current !== null)
        window.clearTimeout(closeTimer.current);
    },
    [],
  );
  return { mounted, closing, expanded: mounted && !closing, open, close, toggle };
}

// Rendered through a portal so the tab-enter transform on the page
// container can't become the fixed panel's containing block.
function BottomSheet({
  title,
  closing,
  busy,
  onClose,
  children,
}: {
  title: string;
  closing: boolean;
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  return createPortal(
    <div className="fixed inset-0 z-50">
      <div
        aria-hidden
        onClick={() => {
          if (!busy) onClose();
        }}
        className={`absolute inset-0 bg-[rgba(33,29,22,0.34)] backdrop-blur-[2px] ${
          closing ? "sheet-backdrop-closing" : "sheet-backdrop"
        }`}
      />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className={`glass pointer-events-auto max-h-[92dvh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-[28px] px-5 pt-3 pb-safe ${
            closing ? "sheet-panel-closing" : "sheet-panel"
          }`}
        >
          <div className="pb-5">
            <div
              aria-hidden
              className="mx-auto h-1 w-10 rounded-full bg-[rgba(33,29,22,0.16)]"
            />
            <div className="mt-3 mb-4 flex items-center justify-between gap-3">
              <h2 className="font-[family-name:var(--font-ledger)] text-lg font-semibold text-[var(--text)]">
                {title}
              </h2>
              <button
                type="button"
                aria-label="关闭弹窗"
                disabled={busy}
                onClick={onClose}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[var(--dim)] disabled:opacity-50"
              >
                <X size={16} aria-hidden />
              </button>
            </div>
            {children}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

// Ease-out count-up for the headline money figures: numbers roll from
// their previous value to the new one when the page opens or a sync
// lands. Honors prefers-reduced-motion by jumping straight to the value.
function useCountUp(target: number, duration = 1500): number {
  const [value, setValue] = useState(0);
  const fromRef = useRef(0);
  useEffect(() => {
    const from = fromRef.current;
    if (
      from === target ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      fromRef.current = target;
      setValue(target);
      return;
    }
    let raf = 0;
    // Anchor the start to the first frame's own timestamp so the progress
    // fraction is always measured on the rAF clock itself.
    let start: number | null = null;
    const step = (now: number) => {
      if (start === null) start = now;
      const t = Math.max(0, Math.min(1, (now - start) / duration));
      const eased = 1 - Math.pow(1 - t, 3);
      const v = from + (target - from) * eased;
      fromRef.current = v;
      setValue(v);
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return value;
}

// A money figure that counts up to its value. While rolling it shows
// whole yuan only — flickering cents on every frame read as garbled
// text, especially on the account page where eight figures roll at
// once — and settles on the exact amount (cents included) at the end.
// Tabular numerals keep the width from jittering as digits change.
function AnimatedMoney({ value }: { value: number }) {
  const v = useCountUp(value, 1000);
  const settled = Math.abs(v - value) < 0.005;
  return (
    <span className="tabular-nums">
      {fmt(settled ? value : Math.round(v))}
    </span>
  );
}

// 小眼睛状态（总览五项 + 账户页净资产 / 资金账户两项，各一个，
// 互不影响）。「默认
// 状态」在我的「隐藏显示」里统一管理、持久存在 localStorage；每次
// 进入/刷新账本时按默认状态初始化，之后手动点小眼睛只改当次显示、
// 不改默认。在设置里改默认时当次也跟着变，免得切回总览还是旧样子。
// 近月收入 / 分期欠款卡片上不加小眼睛：默认隐藏时金额是 ****，
// 本次查看中点进对应二级页（工资入账 / 分期明细）看完退出后
// reveal 显示，本次内一直显示，退出账本重新进入恢复默认隐藏。
// legacyKey 是改版前存当次状态的旧键：还没设过默认时拿它当默认，
// 之前的隐藏偏好不丢。
function readDefaultHidden(defaultKey: string, legacyKey?: string): boolean {
  try {
    const saved = window.localStorage.getItem(defaultKey);
    if (saved !== null) return saved === "1";
    if (legacyKey) return window.localStorage.getItem(legacyKey) === "1";
  } catch {
    // 读不到就按默认显示，不挡页面。
  }
  return false;
}

function useEyeState(defaultKey: string, legacyKey?: string) {
  const [defaultHidden, setDefaultHiddenState] = useState<boolean>(() =>
    readDefaultHidden(defaultKey, legacyKey),
  );
  const [hidden, setHidden] = useState<boolean>(() =>
    readDefaultHidden(defaultKey, legacyKey),
  );
  const toggle = () => setHidden((v) => !v);
  // 只改当次显示为可见、不动默认（近月收入 / 分期欠款看完二级页
  // 退出后用它显示金额）。
  const reveal = () => setHidden(false);
  const setDefaultHidden = (next: boolean) => {
    setDefaultHiddenState(next);
    setHidden(next);
    try {
      window.localStorage.setItem(defaultKey, next ? "1" : "0");
    } catch {
      // 存不下就只记这次打开期间的设置，不挡切换本身。
    }
  };
  return { hidden, toggle, reveal, defaultHidden, setDefaultHidden };
}

type EyeState = ReturnType<typeof useEyeState>;

// 小眼睛按钮：显示金额时睁眼，隐藏时闭眼。
function EyeToggleButton({
  hidden,
  onToggle,
  hideLabel,
  showLabel,
}: {
  hidden: boolean;
  onToggle: () => void;
  hideLabel: string;
  showLabel: string;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={hidden}
      aria-label={hidden ? showLabel : hideLabel}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--dim)]"
    >
      {hidden ? <EyeOff size={19} aria-hidden /> : <Eye size={19} aria-hidden />}
    </button>
  );
}

function fmtSyncTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function SectionTitle({
  children,
  sub,
}: {
  children: string;
  sub?: string;
}) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="flex items-center gap-1 font-[family-name:var(--font-ledger)] text-lg font-semibold text-[var(--text)]">
        {children}
      </h2>
      {sub ? <span className="text-xs text-[var(--dim)]">{sub}</span> : null}
    </div>
  );
}

function ProgressBar({
  value,
  color,
  trackClass = "bg-[var(--surface-alt)]",
  heightClass = "h-2.5",
  label,
}: {
  value: number;
  color: string;
  trackClass?: string;
  heightClass?: string;
  label: string;
}) {
  // Grow from 0 (or the previous value) to the target width on mount and
  // whenever the value changes, so bars visibly fill when the page opens
  // or a sync lands new numbers.
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setWidth(value));
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={100}
      className={`${heightClass} w-full overflow-hidden rounded-full ${trackClass}`}
    >
      <div
        className="h-full rounded-full transition-[width] duration-700 ease-out"
        style={{ width: `${width}%`, backgroundColor: color }}
      />
    </div>
  );
}

// 本月收支双色占比条：整条 = 收入 + 支出，左边绿色段是收入占比，
// 右边陶土红段是支出占比，两段拼满整条。某一项为 0 时对应段 0 宽；
// 两项都为 0 时整条是灰色空条。百分比小字放在条下方左右两端，
// 段再窄也不会挤。填充动画和 ProgressBar 一致（700ms ease-out）。
// hidden（总览小眼睛闭眼）时百分比小字变成「收入 **%」「支出 **%」，
// 绿红分界动画过渡到正中间 50/50，看不出真实占比；点小眼睛恢复
// 显示时，百分比数字从 50 滚动、进度条从中间滑回，两者同步动画
// 过渡到真实占比（700ms，和条的 width 过渡一致）。
function CashflowRatioBar({
  income,
  expense,
  hidden = false,
}: {
  income: number;
  expense: number;
  hidden?: boolean;
}) {
  const total = income + expense;
  const incomePct = total > 0 ? (income / total) * 100 : 0;
  const expensePct = total > 0 ? (expense / total) * 100 : 0;
  // 显示百分比取整且两段相加为 100（都为 0 时都是 0）。
  const incomeLabel = total > 0 ? Math.round(incomePct) : 0;
  const expenseLabel = total > 0 ? 100 - incomeLabel : 0;
  // 百分比数字的滚动值：隐藏时目标是正中间的 50（显示 ** 看不见
  // 滚动），恢复显示时就从 50 滚回真实值，和进度条同步。
  const incomeAnim = useCountUp(hidden ? 50 : incomeLabel, 700);
  const expenseAnim = useCountUp(hidden ? 50 : expenseLabel, 700);
  const incomeShown = Math.round(incomeAnim);
  const expenseShown = Math.round(expenseAnim);
  // 实际渲染宽度：隐藏时两段各一半，靠已有的 width 过渡滑到中间。
  const incomeWidth = hidden ? 50 : incomePct;
  const expenseWidth = hidden ? 50 : expensePct;
  const [filled, setFilled] = useState(false);
  useEffect(() => {
    const raf = requestAnimationFrame(() => setFilled(true));
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div>
      <div
        role="img"
        aria-label={
          hidden
            ? "本月收支占比已隐藏"
            : `本月收入占收支合计 ${incomeLabel}%，本月支出占 ${expenseLabel}%`
        }
        className="flex h-3 w-full overflow-hidden rounded-full bg-[var(--surface-alt)]"
      >
        <div
          className="h-full transition-[width] duration-700 ease-out"
          style={{
            width: `${filled ? incomeWidth : 0}%`,
            backgroundColor: "#4e9b7a",
          }}
        />
        <div
          className="h-full transition-[width] duration-700 ease-out"
          style={{
            width: `${filled ? expenseWidth : 0}%`,
            backgroundColor: "#c86a54",
          }}
        />
      </div>
      <div className="mt-1.5 flex items-center justify-between text-xs tabular-nums">
        <span style={{ color: "#35795c" }}>
          收入 {hidden ? "**" : incomeShown}%
        </span>
        <span style={{ color: "#b2543f" }}>
          支出 {hidden ? "**" : expenseShown}%
        </span>
      </div>
    </div>
  );
}

type EmergencyInfo = {
  current: number;
  asOfMonth: string | null;
};

// The emergency fund IS the Alipay 攒着 balance. The sheet's 应急金 tab
// can lag behind the month-end 资产总览 row (which the user fills with
// the real balance), so prefer the latest non-blank 支付宝攒着 figure
// from 资产总览; fall back to the 应急金 tab value when no asset month
// has one yet.
function emergencyInfo(snapshot: Snapshot): EmergencyInfo {
  // 应急金就是支付宝攒着这个存钱地：记账/转账动了它，这里立刻跟着
  // 变。账户被改名或删掉时退回 goals 表里记的数。
  const account =
    activeAccounts(snapshot).find((a) => a.id === snapshot.emergency.accountId) ??
    activeAccounts(snapshot).find((a) => a.name === "支付宝攒着");
  if (account) return { current: accountBalance(account), asOfMonth: null };
  if (snapshot.emergency.goalId) {
    return { current: snapshot.emergency.current, asOfMonth: null };
  }
  let current: number | null = null;
  let asOfMonth: string | null = null;
  for (const m of snapshot.assets.months) {
    const v = m.accounts["支付宝攒着"];
    if (v !== null && v !== undefined) {
      current = v;
      asOfMonth = m.month;
    }
  }
  if (current !== null) return { current, asOfMonth };
  return { current: snapshot.emergency.current, asOfMonth: null };
}

type OverviewInfo = {
  // 总资产：最近月份资产总额。
  totalSavings: number | null;
  savingsAsOfMonth: string | null;
  // 总负债：分期欠款剩余。
  installmentDebt: number | null;
  // 净资产 = 总资产 − 总负债，负数如实显示。
  netAssets: number | null;
  // As-of month for the debt figure, in the same cut-off style as the
  // 净资产 tile: the debt is stated as of the end of the latest
  // filled 资产总览 month (the user asked for 截止 YYYY-MM 月底， not
  // the scheduled payoff date).
  installmentAsOfMonth: string | null;
};

// The headline tiles must agree with the detail sections below them, so
// derive them from the same detail data instead of trusting the sheet's
// 总览 summary cells, which lag behind the tabs the user actually keeps
// current (same failure the emergency fund had):
// - 总资产 = the 总额 of the latest filled 资产总览 month (the exact
//   figure the 资产 tab's donut shows for that month); fall back to the
//   总览 totalSavings value only when no asset month is filled yet.
// - 总负债 = installments totalDue − totalPaid, the exact 还剩 figure
//   the 分期 tab computes; fall back to the 总览 value when the
//   installments block carries no totals.
// - 净资产 = 总资产 − 总负债.
function overviewInfo(snapshot: Snapshot): OverviewInfo {
  // 总资产 = 各存钱地余额之和，记一笔立刻变；没有账户时才退回
  // 最近月份的资产总额。
  const accounts = activeAccounts(snapshot);
  let totalSavings: number | null =
    accounts.length > 0
      ? Math.round(accounts.reduce((sum, a) => sum + accountBalance(a), 0) * 100) / 100
      : null;
  let savingsAsOfMonth: string | null = null;
  let latestAssetMonth: string | null = null;
  for (const m of snapshot.assets.months) {
    if (m.month >= "2026-11" && m.total !== null && m.total !== undefined) {
      if (totalSavings === null) totalSavings = m.total;
      latestAssetMonth = m.month;
      if (accounts.length === 0) savingsAsOfMonth = m.month;
    }
  }
  if (totalSavings === null) totalSavings = snapshot.overview.totalSavings;
  const { totalDue, totalPaid } = snapshot.installments;
  const installmentDebt =
    totalDue > 0 ? Math.max(0, totalDue - totalPaid) : snapshot.overview.installmentDebt;
  // The debt figure is cut off at the same month-end as the savings
  // figure next to it: the latest filled 资产总览 month.
  const installmentAsOfMonth = latestAssetMonth;
  const netAssets =
    totalSavings !== null && installmentDebt !== null
      ? Math.round((totalSavings - installmentDebt) * 100) / 100
      : null;
  return { totalSavings, savingsAsOfMonth, installmentDebt, netAssets, installmentAsOfMonth };
}

type LatestIncomeInfo = {
  amount: number;
  month: string | null;
};

// The 总览 headline income is the latest month's actual take-home from
// the 工资记录 tab (基本工资 + 考核奖), not the sheet's planned 月收入
// figure — the user wants to see what actually landed most recently.
// Falls back to the planned overview.monthlyIncome when no salary
// records have been synced yet.
function latestIncomeInfo(snapshot: Snapshot): LatestIncomeInfo {
  const rows = snapshot.salary;
  if (rows && rows.length > 0) {
    let latest: SalaryMonth | null = null;
    for (const m of rows) {
      if (latest === null || m.month > latest.month) latest = m;
    }
    if (latest) {
      return { amount: (latest.assessmentBonus ?? 0) + latest.basePay, month: latest.month };
    }
  }
  return { amount: snapshot.overview.monthlyIncome, month: null };
}

type MonthlyCashflowInfo = {
  income: number;
  expense: number;
};

// 本月收支：记账 records 里当月（上海时间）的收入 / 支出分别合计，
// 和记账页的本月汇总同一份数据。没有记账时两边都是 0。
function monthlyCashflowInfo(snapshot: Snapshot): MonthlyCashflowInfo {
  const month = todayShanghai().slice(0, 7);
  let income = 0;
  let expense = 0;
  for (const r of snapshot.records ?? []) {
    if (!r.date.startsWith(month)) continue;
    if (r.type === "收入") income += r.amount;
    else if (r.type === "支出") expense += r.amount;
  }
  return {
    income: Math.round(income * 100) / 100,
    expense: Math.round(expense * 100) / 100,
  };
}

// 还要存 N 个月 -> 预计达成的年月（从本月往后推 N 个月，上海时间）。
// 每月存入的日子不固定，所以文案里说「前后」，不报死日期。
function etaMonthLabel(monthsLeft: number): string {
  const [y = 2026, m = 1] = todayShanghai().slice(0, 7).split("-").map(Number);
  const total = y * 12 + (m - 1) + monthsLeft;
  return `${Math.floor(total / 12)}年${(total % 12) + 1}月`;
}

// 储蓄目标详细页每个目标下面的一排四格：目标 / 已完成 / 每月存 /
// 预计达成，小图标 + 标签 + 值，和账户页净资产下面两列同一套样式。
function GoalStatGrid({
  target,
  progress,
  monthly,
  eta,
  color,
}: {
  target: string;
  progress: string;
  monthly: string;
  eta: string;
  color: string;
}) {
  const cells = [
    { label: "目标", Icon: Target, value: target },
    { label: "已完成", Icon: Check, value: progress },
    { label: "每月存", Icon: CalendarDays, value: monthly },
    { label: "预计达成", Icon: Clock, value: eta },
  ] as const;
  return (
    <div className="mt-4 grid grid-cols-4 divide-x divide-[var(--border)] border-t border-[var(--border)] pt-3">
      {cells.map(({ label, Icon, value }) => (
        <div
          key={label}
          className="flex min-w-0 flex-col items-center gap-0.5 px-1 text-center"
        >
          <span
            aria-hidden
            className="flex h-6 w-6 items-center justify-center rounded-full"
            style={{ backgroundColor: `${color}1f`, color }}
          >
            <Icon size={14} strokeWidth={1.9} aria-hidden />
          </span>
          <span className="text-[11px] leading-tight text-[var(--dim)]">{label}</span>
          <span
            className="whitespace-nowrap font-[family-name:var(--font-ledger)] text-[13px] font-semibold leading-tight text-[var(--text)]"
          >
            {value}
          </span>
        </div>
      ))}
    </div>
  );
}

type TravelInfo = {
  current: number | null;
  monthlyDeposit: number | null;
  asOfMonth: string | null;
};

// The travel fund lives in the work WeChat 零钱通 (user's standing setup).
// Prefer the snapshot's travel field; for snapshots saved before it
// existed, derive the same figures from the asset months + allocation.
function travelInfo(snapshot: Snapshot): TravelInfo {
  const account =
    activeAccounts(snapshot).find((a) => a.id === snapshot.travel?.accountId) ??
    activeAccounts(snapshot).find((a) => a.name === "微信零钱通");
  if (account) {
    return {
      current: accountBalance(account),
      monthlyDeposit: snapshot.travel?.monthlyDeposit ?? null,
      asOfMonth: null,
    };
  }
  if (snapshot.travel) {
    return {
      current: snapshot.travel.current,
      monthlyDeposit: snapshot.travel.monthlyDeposit,
      asOfMonth: snapshot.travel.asOfMonth,
    };
  }
  let current: number | null = null;
  let asOfMonth: string | null = null;
  for (const m of snapshot.assets.months) {
    const v = m.accounts["微信零钱通"];
    if (v !== null && v !== undefined) {
      current = v;
      asOfMonth = m.month;
    }
  }
  const row = snapshot.overview.allocation.find((r) => r.label.includes("旅游"));
  return { current, monthlyDeposit: row?.amount ?? null, asOfMonth };
}

function monthsBetween(from: string, to: string): number | null {
  const f = /^(\d{4})-(\d{1,2})/.exec(from);
  const t = /^(\d{4})-(\d{1,2})/.exec(to);
  const fy = f?.[1];
  const fm = f?.[2];
  const ty = t?.[1];
  const tm = t?.[2];
  if (!fy || !fm || !ty || !tm) return null;
  return (Number(ty) - Number(fy)) * 12 + (Number(tm) - Number(fm));
}

// The Urumqi trip is planned for May 2027 (user's stated plan); the
// projection counts the monthly deposits from the balance's month up to
// and including the trip month.
const TRIP_MONTH = "2027-05";

function salaryTotal(m: SalaryMonth): number {
  return (m.assessmentBonus ?? 0) + m.basePay;
}

// Add/edit one month's salary: month + 基本工资 + 考核奖 + note, saved
// into the salaries table (the 合计 column is recomputed server-side).
function SalaryEditForm({
  initial,
  existing,
  onClose,
  onBusyChange,
}: {
  initial: SalaryMonth | null;
  existing: SalaryMonth[];
  onClose: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const monthHint = useMonthPlaceholder();
  const [month, setMonth] = useState(initial?.month ?? "");
  const [baseText, setBaseText] = useState(initial ? String(initial.basePay) : "");
  const [bonusText, setBonusText] = useState(
    initial?.assessmentBonus !== null && initial?.assessmentBonus !== undefined
      ? String(initial.assessmentBonus)
      : "",
  );
  const [noteText, setNoteText] = useState(initial?.note ?? "");
  const [note, setNote] = useState<string | null>(null);
  const edit = useFinanceEdit((message) => {
    setNote(message);
    if (message.startsWith("已保存")) onClose();
  });
  const save = () => {
    if (!/^\d{4}-\d{2}$/.test(month.trim())) {
      setNote("月份要填成 2026-12 这样的格式");
      return;
    }
    const base = parseAmount(baseText);
    const bonus = bonusText.trim() === "" ? 0 : parseAmount(bonusText);
    if (base === null || bonus === null) {
      setNote("基本工资和考核奖要填不小于 0 的数字");
      return;
    }
    const found = existing.find((m) => m.month === month.trim());
    const id = found?.id ?? `SAL-${month.trim().replace("-", "")}`;
    edit.mutate([
      {
        table: "salaries",
        id,
        fields: { month: month.trim(), base, bonus, note: noteText.trim() },
      },
    ]);
  };
  useEffect(() => {
    onBusyChange?.(edit.isPending);
  }, [edit.isPending, onBusyChange]);
  return (
    <div>
      <div className="grid grid-cols-3 gap-3">
        <FormField label="月份" value={month} onChange={setMonth} placeholder={monthHint} />
        <FormField label="基本工资" value={baseText} onChange={setBaseText} inputMode="decimal" />
        <FormField label="考核奖" value={bonusText} onChange={setBonusText} inputMode="decimal" placeholder="没发就空着" />
      </div>
      <div className="mt-3">
        <FormField label="备注" value={noteText} onChange={setNoteText} placeholder="可空" />
      </div>
      <SaveCancel saving={edit.isPending} onSave={save} onCancel={onClose} />
      <EditNote text={note} />
    </div>
  );
}

// Salary history from the database's salaries table, shown in the 二级页
// 「工资入账」opened from 总览快捷按键的收入 (moved there
// from the 统计 tab at the user's request, 2026-12-21).
// A ‹ YYYY年 › switcher in the header steps through
// the years present in the data (arrows grey out at the ends, so a year
// with no records never opens an empty card); the whole card follows the
// picked year: the year's total take-home up top, then one stacked bar
// per month for all twelve months （基本工资 green + 考核奖 amber).
// Months with no record keep a light-grey empty slot labelled 未记录 so
// the year reads complete. Tapping a recorded month shows its split
// below the chart.
function SalarySection({ snapshot }: { snapshot: Snapshot }) {
  const rows = snapshot.salary;
  const sorted = rows
    ? [...rows].sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0))
    : [];
  const [pickedYear, setPickedYear] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  // Only the 1–12 month bars collapse/expand via the header chevron;
  // the year total, the legend and the selected month's detail stay
  // visible either way (user request, 2026-12-06). The months start
  // collapsed. Collapsing only clips the container — the month bars
  // keep their computed widths and don't re-animate. The month list
  // unmounts once the collapse animation finishes (and mounts a frame
  // before the expand animation runs), so a settled collapsed card
  // holds no clipped month buttons at all.
  const [expanded, setExpanded] = useState(false);
  const sheet = useBottomSheet<SalaryMonth | null>();
  const [bodyMounted, setBodyMounted] = useState(false);
  const [bodyOpen, setBodyOpen] = useState(false);
  useEffect(() => {
    if (expanded) {
      setBodyMounted(true);
      return;
    }
    setBodyOpen(false);
    const t = window.setTimeout(() => setBodyMounted(false), 320);
    return () => window.clearTimeout(t);
  }, [expanded]);
  useEffect(() => {
    if (!expanded || !bodyMounted) return;
    const raf = requestAnimationFrame(() => setBodyOpen(true));
    return () => cancelAnimationFrame(raf);
  }, [expanded, bodyMounted]);
  if (rows === undefined) {
    return (
      <section aria-label="工资入账" className="glass card-press rounded-[var(--radius)] p-5">
        <SectionTitle>工资入账</SectionTitle>
        <p className="text-sm leading-relaxed text-[var(--dim)]">
          数据库里还没读到工资记录，点一下「刷新」再看看。
        </p>
      </section>
    );
  }
  if (sorted.length === 0) {
    return (
      <section aria-label="工资入账" className="glass card-press rounded-[var(--radius)] p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="shrink-0 whitespace-nowrap font-[family-name:var(--font-ledger)] text-[15px] font-semibold text-[var(--text)]">
            工资入账
          </h2>
          <EditButton
            label="新增工资记录"
            icon="plus"
            popupOpen={sheet.sheet !== null}
            onClick={() => sheet.open(null)}
          />
        </div>
        <p className="text-sm leading-relaxed text-[var(--dim)]">
          数据库里还没有工资记录，点「新增」记下第一个月的工资吧。
        </p>
        {sheet.sheet ? (
          <BottomSheet
            key={sheet.sheet.nonce}
            title="新增工资记录"
            closing={sheet.closing}
            busy={sheet.busy}
            onClose={() => sheet.close(sheet.sheet?.nonce)}
          >
            <SalaryEditForm
              initial={sheet.sheet.payload}
              existing={sorted}
              onClose={() => sheet.close(sheet.sheet?.nonce)}
              onBusyChange={sheet.setBusy}
            />
          </BottomSheet>
        ) : null}
      </section>
    );
  }
  const years: string[] = [];
  for (const m of sorted) {
    const y = m.month.slice(0, 4);
    if (!years.includes(y)) years.push(y);
  }
  const year = pickedYear && years.includes(pickedYear) ? pickedYear : years[years.length - 1]!;
  const yearIdx = years.indexOf(year);
  const yearRows = sorted.filter((m) => m.month.startsWith(year));
  const byMonth = new Map<number, SalaryMonth>();
  for (const m of yearRows) byMonth.set(Number(m.month.slice(5, 7)), m);
  const yearTotal = yearRows.reduce((s, m) => s + salaryTotal(m), 0);
  const maxTotal = Math.max(...yearRows.map(salaryTotal), 1);
  const yearLatest: SalaryMonth = yearRows[yearRows.length - 1]!;
  const selected = yearRows.find((m) => m.month === selectedMonth) ?? yearLatest;
  const switchYear = (next: string) => {
    setPickedYear(next);
    setSelectedMonth(null);
  };
  return (
    <section aria-label="工资入账" className="glass card-press rounded-[var(--radius)] p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        {/* 窄屏（360px）下标题一行显示完：字号略小 + nowrap 不换行，
            同行控件收紧间距自适应收缩。 */}
        <h2 className="shrink-0 whitespace-nowrap font-[family-name:var(--font-ledger)] text-[15px] font-semibold text-[var(--text)]">
          工资入账
        </h2>
        <div className="flex min-w-0 items-center gap-1">
          <button
            type="button"
            aria-label="上一年"
            disabled={yearIdx <= 0}
            onClick={() => switchYear(years[yearIdx - 1]!)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-[var(--text)] disabled:opacity-35"
          >
            <ChevronLeft size={18} aria-hidden />
          </button>
          <span
            className="min-w-11 shrink-0 whitespace-nowrap text-center font-[family-name:var(--font-ledger)] text-sm font-semibold text-[var(--text)]"
            aria-live="polite"
          >
            {year}年
          </span>
          <button
            type="button"
            aria-label="下一年"
            disabled={yearIdx >= years.length - 1}
            onClick={() => switchYear(years[yearIdx + 1]!)}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-[var(--text)] disabled:opacity-35"
          >
            <ChevronRight size={18} aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            aria-controls="salary-months"
            aria-label={expanded ? "收起工资月份" : "展开工资月份"}
            className="flex shrink-0 items-center justify-center rounded-full p-1 text-[var(--dim)]"
          >
            <ChevronDown
              size={18}
              aria-hidden
              className={`transition-transform duration-300 ${expanded ? "rotate-180" : ""}`}
            />
          </button>
          <EditButton
            label="新增或编辑工资记录"
            icon="plus"
            popupOpen={sheet.sheet !== null}
            onClick={() => sheet.open(selected)}
          />
        </div>
      </div>
      {sheet.sheet ? (
        <BottomSheet
          key={sheet.sheet.nonce}
          title={
            sheet.sheet.payload
              ? `${sheet.sheet.payload.month.slice(0, 4)}年${Number(sheet.sheet.payload.month.slice(5, 7))}月工资`
              : "新增工资记录"
          }
          closing={sheet.closing}
          busy={sheet.busy}
          onClose={() => sheet.close(sheet.sheet?.nonce)}
        >
          <SalaryEditForm
            initial={sheet.sheet.payload}
            existing={sorted}
            onClose={() => sheet.close(sheet.sheet?.nonce)}
            onBusyChange={sheet.setBusy}
          />
        </BottomSheet>
      ) : null}
      <div className="flex items-end gap-3">
        <span className="font-[family-name:var(--font-ledger)] text-4xl font-semibold leading-none text-[var(--accent)]">
          <AnimatedMoney value={yearTotal} />
        </span>
        <span className="pb-0.5 text-sm text-[var(--dim)]">{year}年总工资</span>
      </div>
      <p className="mt-2 text-sm text-[var(--dim)]">
        已记录 {yearRows.length} 个月
        {yearRows.length < 12 ? `，还有 ${12 - yearRows.length} 个月没记` : ""}
      </p>
      <div
        id="salary-months"
        className="grid transition-[grid-template-rows] duration-300 ease-out motion-reduce:transition-none"
        style={{ gridTemplateRows: bodyOpen ? "1fr" : "0fr" }}
      >
        <div className="min-h-0 overflow-hidden">
          {bodyMounted ? (
      <div
        className="mt-5 space-y-2"
        role="group"
        aria-label={`${year}年每月工资柱状图：${yearRows
          .map((m) => `${m.month} 实发 ${fmt(salaryTotal(m))}`)
          .join("；")}`}
      >
        {Array.from({ length: 12 }, (_, i) => i + 1).map((mm) => {
          const monthKey = `${year}-${String(mm).padStart(2, "0")}`;
          const m = byMonth.get(mm);
          if (!m) {
            return (
              <div key={monthKey} className="flex w-full items-center gap-2.5 px-1.5 py-1">
                <span className="w-10 shrink-0 text-xs text-[var(--dim)]">{shortMonth(monthKey)}</span>
                <span className="flex h-4 min-w-0 flex-1 rounded-[4px] border border-dashed border-[var(--border)] bg-[var(--surface-alt)] opacity-50" />
                <span className="w-[4.7rem] shrink-0 text-right text-xs text-[var(--dim)]">未记录</span>
              </div>
            );
          }
          const total = salaryTotal(m);
          const isSelected = m.month === selected.month;
          return (
            <button
              key={m.month}
              type="button"
              aria-label={`查看 ${m.month} 的工资明细`}
              aria-pressed={isSelected}
              onClick={() => setSelectedMonth(m.month)}
              className={`flex w-full items-center gap-2.5 rounded-lg px-1.5 py-1 text-left ${
                isSelected ? "bg-[var(--accent-soft)]" : ""
              }`}
            >
              <span className="w-10 shrink-0 text-xs text-[var(--dim)]">{shortMonth(m.month)}</span>
              <span className="flex h-4 min-w-0 flex-1 overflow-hidden rounded-[4px] bg-[var(--surface-alt)]">
                <span
                  className="h-full bg-[var(--accent)] transition-[width] duration-[1500ms] ease-out"
                  style={{ width: `${(m.basePay / maxTotal) * 100}%` }}
                />
                {m.assessmentBonus !== null && m.assessmentBonus > 0 ? (
                  <span
                    className="h-full bg-[var(--amber)] transition-[width] duration-[1500ms] ease-out"
                    style={{ width: `${(m.assessmentBonus / maxTotal) * 100}%` }}
                  />
                ) : null}
              </span>
              <span className="w-[4.7rem] shrink-0 text-right font-[family-name:var(--font-ledger)] text-sm font-medium text-[var(--text)]">
                {fmt(total)}
              </span>
            </button>
          );
        })}
      </div>
          ) : null}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--dim)]">
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-[3px] bg-[var(--accent)]" />
          基本工资
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-[3px] bg-[var(--amber)]" />
          考核奖
        </span>
      </div>
      <div className="mt-3 border-t border-[var(--border)] pt-3.5" aria-live="polite">
        <p className="text-sm text-[var(--text)]">
          {selected.month.slice(0, 4)}年{Number(selected.month.slice(5, 7))}月：实发{" "}
          <strong>{fmt(salaryTotal(selected))}</strong>
          <span className="text-[var(--dim)]">
            {" "}
            = 基本工资 {fmt(selected.basePay)}
            {selected.assessmentBonus !== null
              ? ` + 考核奖 ${fmt(selected.assessmentBonus)}`
              : "（没记考核奖）"}
          </span>
        </p>
        {selected.note ? (
          <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">{selected.note}</p>
        ) : null}
      </div>
    </section>
  );
}

function InstallmentGroup({
  project,
  items,
  onToggle,
  toggling,
  detail = false,
  hideHeader = false,
}: {
  project: string;
  items: InstallmentItem[];
  onToggle: (item: InstallmentItem) => void;
  toggling: boolean;
  // 二级页「分期明细」里在圆圈下面再逐期列一行（期数/月份/金额/状态），
  // 点那一行也能切换已还/未还，和点圆圈一样写数据库。
  detail?: boolean;
  // 计划管理卡片自己有标题行（带编辑/删除），这里就不再重复一遍。
  hideHeader?: boolean;
}) {
  const paidCount = items.filter((i) => i.paid).length;
  const paidSum = items.filter((i) => i.paid).reduce((s, i) => s + i.amount, 0);
  const totalSum = items.reduce((s, i) => s + i.amount, 0);
  const next = items.find((i) => !i.paid);
  return (
    <div>
      {hideHeader ? null : (
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-base font-medium text-[var(--text)]">{project}</h3>
          <span className="text-sm text-[var(--dim)]">
            已还 {paidCount}/{items.length} 期 · 还剩 {fmt(totalSum - paidSum)}
          </span>
        </div>
      )}
      <div
        className="mt-3 flex flex-wrap gap-1.5"
        role="img"
        aria-label={`${project} 还款期数进度：已还 ${paidCount} 期，共 ${items.length} 期`}
      >
        {items.map((item) => (
          <button
            key={item.period}
            type="button"
            disabled={toggling || !item.id}
            aria-label={`${project}第${item.period}期 ${item.month.slice(0, 7)} ${fmt(item.amount)}，现在${item.paid ? "已还" : "未还"}，点一下标记为${item.paid ? "未还" : "已还"}`}
            title={`第${item.period}期 ${item.month} ${fmt(item.amount)} ${item.paid ? "已还" : "未还"}，点一下切换`}
            onClick={() => onToggle(item)}
            className={
              item.paid
                ? "flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent)] text-[11px] font-medium text-white disabled:opacity-60"
                : item === next
                  ? "flex h-7 w-7 items-center justify-center rounded-full border-2 border-[var(--amber)] text-[11px] font-medium text-[var(--amber)] disabled:opacity-60"
                  : "flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border)] text-[11px] text-[var(--dim)] disabled:opacity-60"
            }
          >
            {item.period}
          </button>
        ))}
      </div>
      {next ? (
        <p className="mt-2.5 text-xs text-[var(--dim)]">
          下一期：第{next.period}期 · {next.month.slice(0, 7)} · {fmt(next.amount)}
          {project.includes("iPhone") || project.includes("iPad")
            ? "（每月25号还）"
            : ""}
          ·
          还了就点一下那期圆圈{detail ? "或下面那一行" : ""}
        </p>
      ) : (
        <p className="mt-2.5 text-xs text-[var(--accent)]">这个分期已经全部还完啦</p>
      )}
      {detail ? (
        <ul className="mt-3 divide-y divide-[var(--border)] border-t border-[var(--border)]">
          {items.map((item) => (
            <li key={item.period}>
              <button
                type="button"
                disabled={toggling || !item.id}
                aria-label={`切换${project}第${item.period}期状态，现在${item.paid ? "已还" : "未还"}，点一下标记为${item.paid ? "未还" : "已还"}`}
                onClick={() => onToggle(item)}
                className="flex w-full items-center gap-3 py-2.5 text-left disabled:opacity-60"
              >
                <span className="w-12 shrink-0 text-sm font-medium text-[var(--text)]">
                  第{item.period}期
                </span>
                <span className="flex-1 text-sm text-[var(--dim)]">
                  {item.month.slice(0, 4)}年{Number(item.month.slice(5, 7))}月
                </span>
                <span className="font-[family-name:var(--font-ledger)] text-sm font-medium text-[var(--text)]">
                  {fmt(item.amount)}
                </span>
                <span
                  className={
                    item.paid
                      ? "flex w-14 shrink-0 items-center justify-center gap-1 rounded-full bg-[var(--accent-soft)] px-2 py-1 text-[11px] font-medium text-[var(--accent)]"
                      : item === next
                        ? "flex w-14 shrink-0 items-center justify-center rounded-full bg-[var(--amber-soft)] px-2 py-1 text-[11px] font-medium text-[var(--amber)]"
                        : "flex w-14 shrink-0 items-center justify-center rounded-full bg-[var(--surface-alt)] px-2 py-1 text-[11px] text-[var(--dim)]"
                  }
                >
                  {item.paid ? <Check size={12} aria-hidden /> : null}
                  {item.paid ? "已还" : "未还"}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

// One card, one block per installment project (iPhone 18 Pro, iPad mini 8),
// stacked vertically one after another. detail=true is the 二级页
// 「分期明细」version: 总应还/已还/剩余汇总在顶部，每组下面逐期列明细。
function InstallmentsSection({
  snapshot,
  detail = false,
}: {
  snapshot: Snapshot;
  detail?: boolean;
}) {
  const { installments } = snapshot;
  const remaining = Math.max(0, installments.totalDue - installments.totalPaid);
  const groups = new Map<string, InstallmentItem[]>();
  for (const item of installments.items) {
    const list = groups.get(item.project) ?? [];
    list.push(item);
    groups.set(item.project, list);
  }
  const entries = [...groups.entries()];
  const [editNote, setEditNote] = useState<string | null>(null);
  const edit = useFinanceEdit(setEditNote);
  const toggle = (item: InstallmentItem) => {
    if (!item.id) return;
    edit.mutate([
      {
        table: "installment_details",
        id: item.id,
        fields: { status: item.paid ? "未还" : "已还" },
      },
    ]);
  };

  return (
    <section aria-label="分期还款进度" className="glass card-press rounded-[var(--radius)] p-5">
      {detail ? (
        <div className="grid grid-cols-3 gap-3 text-center">
          <div>
            <div className="text-[11px] text-[var(--dim)]">总应还</div>
            <div className="mt-1 font-[family-name:var(--font-ledger)] text-xl font-semibold text-[var(--text)]">
              <AnimatedMoney value={installments.totalDue} />
            </div>
          </div>
          <div>
            <div className="flex items-center justify-center gap-1 text-[11px] text-[var(--dim)]">
              <Check size={13} aria-hidden className="text-[var(--accent)]" />
              已还
            </div>
            <div className="mt-1 font-[family-name:var(--font-ledger)] text-xl font-semibold text-[var(--accent)]">
              <AnimatedMoney value={installments.totalPaid} />
            </div>
          </div>
          <div>
            <div className="flex items-center justify-center gap-1 text-[11px] text-[var(--dim)]">
              <CreditCard size={13} aria-hidden className="text-[var(--clay)]" />
              剩余
            </div>
            <div className="mt-1 font-[family-name:var(--font-ledger)] text-xl font-semibold text-[var(--clay)]">
              <AnimatedMoney value={remaining} />
            </div>
          </div>
        </div>
      ) : (
        <>
          <SectionTitle sub={`总共 ${fmt(installments.totalDue)}`}>分期还款</SectionTitle>
          <div className="flex items-end gap-3">
            <span className="font-[family-name:var(--font-ledger)] text-3xl font-semibold leading-none text-[var(--clay)]">
              还剩 <AnimatedMoney value={remaining} />
            </span>
            <span className="pb-0.5 text-sm text-[var(--dim)]">已还 {fmt(installments.totalPaid)}</span>
          </div>
        </>
      )}
      <div className="mt-3">
        <ProgressBar
          value={pct(installments.totalPaid, installments.totalDue)}
          color="var(--clay)"
          label="分期还款总进度"
        />
      </div>
      <div className="mt-5 space-y-6">
        {entries.map(([project, items], i) => (
          <div
            key={project}
            aria-label={`${project}分期进度`}
            className={i > 0 ? "border-t border-[var(--border)] pt-5" : undefined}
          >
            <InstallmentGroup
              project={project}
              items={items}
              onToggle={toggle}
              toggling={edit.isPending}
              detail={detail}
            />
          </div>
        ))}
      </div>
      <EditNote text={editNote} />
    </section>
  );
}

// 二级页面 shell: opened from the 总览快捷按键 card and the
// 近月收入 / 分期欠款 cards （分期 → 分期明细，收入 → 工资入账）,
// slides in from the right over
// the 总览 page (which stays mounted underneath, so its scroll and
// state survive), back button top-left slides it out. The bottom menu
// (z-20) stays above it and 总览 stays selected.
function SubPage({
  title,
  Icon,
  iconClassName,
  closing,
  onBack,
  backLabel = "返回总览",
  children,
}: {
  title: string;
  Icon: LucideIcon;
  iconClassName: string;
  closing: boolean;
  onBack: () => void;
  // 返回按钮的无障碍标签：从总览进的二级页回总览，从我的进的回我的。
  backLabel?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className={`subpage fixed inset-0 z-10 overflow-y-auto overscroll-contain ${
        closing ? "subpage-closing" : ""
      }`}
    >
      <div className="mx-auto w-full max-w-2xl px-4 pb-28 pt-5">
        <div className="mb-4 grid grid-cols-[1fr_auto_1fr] items-center">
          <button
            type="button"
            autoFocus
            aria-label={backLabel}
            onClick={onBack}
            className="glass flex items-center gap-0.5 justify-self-start rounded-full py-1.5 pl-2 pr-3 text-sm font-medium text-[var(--accent)]"
          >
            <ChevronLeft size={18} aria-hidden />
            返回
          </button>
          <h2 className="flex items-center gap-1.5 font-[family-name:var(--font-ledger)] text-lg font-semibold text-[var(--text)]">
            <Icon size={18} aria-hidden className={iconClassName} />
            {title}
          </h2>
          <span aria-hidden />
        </div>
        {children}
      </div>
    </div>
  );
}

function InstallmentDetailPage({
  snapshot,
  closing,
  onBack,
  backLabel = "返回总览",
}: {
  snapshot: Snapshot;
  closing: boolean;
  onBack: () => void;
  // 从账户页计划管理进时返回账户，从总览进时返回总览。
  backLabel?: string;
}) {
  return (
    <SubPage
      title="分期明细"
      Icon={CreditCard}
      iconClassName="text-[var(--clay)]"
      closing={closing}
      onBack={onBack}
      backLabel={backLabel}
    >
      <InstallmentsSection snapshot={snapshot} detail />
    </SubPage>
  );
}

// 二级页面「工资入账」: the whole salary card as it was on the 统计 tab
// (year switcher, collapse, bottom-sheet editing), reached from 总览
// 快捷按键的「收入」and the 近月收入 card.
function SalaryDetailPage({
  snapshot,
  closing,
  onBack,
}: {
  snapshot: Snapshot;
  closing: boolean;
  onBack: () => void;
}) {
  return (
    <SubPage
      title="工资入账"
      Icon={TrendingUp}
      iconClassName="text-[var(--accent)]"
      closing={closing}
      onBack={onBack}
    >
      <SalarySection snapshot={snapshot} />
    </SubPage>
  );
}

function WidgetPreviewPage({ fetchedAt, closing, onBack }: {
  fetchedAt: string | null;
  closing: boolean;
  onBack: () => void;
}) {
  const {account}=useBook();
  const [transparent, setTransparent] = useState(false);
  const [images, setImages] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    widget.preview({ transparent }).then(({ images }) => { if (live) setImages(images); })
      .catch(() => { if (live) setImages([]); });
    return () => { live = false; };
  }, [account,fetchedAt, transparent]);
  return (
    <SubPage title="小组件预览" Icon={LayoutGrid} iconClassName="text-[#3e7cb1]"
      closing={closing} onBack={onBack} backLabel="返回我的">
      <section className="rounded-3xl bg-[#edf7fa] px-4 py-5 text-[#193447]">
        <p className="text-sm">点击卡片选择账户，点眼睛隐藏金额。{account?"显示当前账号的本机账本，点加号打开应用记账。":"点加号直接在本地记账。"}</p>
        <div className="mt-4 flex justify-center gap-2">
          {["纯白背景","透明玻璃"].map((name,i) => (
            <button key={name} aria-pressed={transparent === !!i} onClick={() => setTransparent(!!i)}
              className="rounded-full px-4 py-2 text-sm bg-white aria-pressed:bg-[#8de0da]">{name}</button>
          ))}
        </div>
        {!images ? "正在生成预览…" : !images.length ? "请在 Android 应用内查看预览" :
          images.map((src, i) => (
            <figure key={i} className="mt-5 text-center">
              <img className="mx-auto" style={{ width: i === 0 ? "50%" : "100%" }}
                src={src} alt="桌面组件实时预览" />
              <figcaption className="mt-2 text-sm">{["小尺寸 2×2","中尺寸 4×2","大尺寸 4×4"][i]}</figcaption>
            </figure>
          ))}
      </section>
    </SubPage>
  );
}

type MineInfoPageId = "profile" | "categories" | "reminders" | "about";

function InstalledVersion(){
  const [name,setName]=useState("");
  useEffect(()=>{
    void appUpdater.getChannel().then(({version,channel})=>setName(version||APP_VERSION+(channel==="test"?"-test":""))).catch(()=>{});
  },[]);
  return name?<span className="shrink-0 text-xs text-[var(--dim)]">v{name}</span>:null;
}
function MineEntryRow({
  Icon,
  iconClassName,
  title,
  description,
  ariaLabel,
  onClick,
}: {
  Icon: LucideIcon;
  iconClassName: string;
  title: string;
  description: string;
  ariaLabel: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={onClick}
      className="flex min-h-14 w-full items-center gap-2.5 py-2 text-left"
    >
      <span
        aria-hidden
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${iconClassName}`}
      >
        <Icon size={17} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-[family-name:var(--font-ledger)] text-[15px] font-semibold leading-tight text-[var(--text)]">
          {title}
        </span>
        <span className="mt-0.5 block truncate text-xs leading-snug text-[var(--dim)]">
          {description}
        </span>
      </span>
      {title==="关于 Ownly"&&<InstalledVersion />}
      <ChevronRight size={17} aria-hidden className="shrink-0 text-[var(--dim)]" />
    </button>
  );
}

function MineGroupCard({label,children}:{label:string;children:ReactNode}){
  return <section aria-label={label} className="glass rounded-[var(--radius)] px-4 py-2.5">
    <h2 className="pb-1.5 font-[family-name:var(--font-ledger)] text-[15px] font-semibold leading-tight text-[var(--text)]">{label}</h2>
    <div className="divide-y divide-[var(--border)] border-t border-[var(--border)]">{children}</div>
  </section>;
}

// 我的页说明类二级页共用壳：个人与设置 / 分类管理（简单版）/
// 提醒设置 / 关于 Ownly。内容只写现在真实的状态，没做的功能明确说
// 之后做，不假装能用。
function MineInfoPage({
  page,
  snapshot,
  closing,
  onBack,
}: {
  page: MineInfoPageId;
  snapshot: Snapshot;
  closing: boolean;
  onBack: () => void;
}) {
  const [feedback,setFeedback]=useState(false);
  useBackDismiss(feedback,()=>setFeedback(false));
  const [notes,setNotes]=useState("");
  const [channel, setChannel] = useState<"official" | "test" | null>(null);
  const [buildName, setBuildName] = useState("");
  const [switchPair, setSwitchPair] = useState(confirmedPair);
  const [pairWarning, setPairWarning] = useState("");
  const updateBusy = useRef(false);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [latestRelease, setLatestRelease] = useState<{ version: string; url: string } | null>(null);
  const [updateMessage, setUpdateMessage] = useState("");
  const [updateDownloading, setUpdateDownloading] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [downloadPercent, setDownloadPercent] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    void appUpdater.getChannel().then(({ channel: detected, version }) => {
      if (active) {
        setChannel(detected);
        setBuildName(version ?? "");
      }
    }).catch(() => {
      if (active) setChannel("official");
    });
    return () => { active = false; };
  }, []);
  const [packageName, setPackageName] = useState("");
  const installRelease = async (url: string, source = "") => {
    if (updateBusy.current) return;
    updateBusy.current = true;
    if (source) setLatestRelease(null);
    setPackageName(source);
    setUpdateDownloading(true);
    setDownloadPercent(0);
    setUpdateMessage("");
    let listener: PluginListenerHandle | undefined;
    let listening = true;
    try {
      listener = await appUpdater.addListener("downloadProgress", (progress) => {
        if (listening) setDownloadPercent(progress.percent >= 0 ? progress.percent : null);
      });
      await appUpdater.downloadApk({ url });
    } catch {
      setUpdateMessage("下载失败，请检查网络");
      setUpdateDownloading(false);
      setDownloadPercent(null);
      updateBusy.current = false;
      return;
    } finally {
      listening = false;
      await listener?.remove().catch(() => {});
    }
    setDownloadPercent(100);
    setUpdateMessage("下载完成，正在打开系统安装界面…");
    setUpdateDownloading(false);
    setUpdateInstalling(true);
    try {
      await appUpdater.installApk();
    } catch {
      setUpdateMessage("未授予安装权限或无法打开安装界面，请在系统设置中允许安装未知应用后重试");
    } finally {
      updateBusy.current = false;
      setUpdateInstalling(false);
      setUpdateDownloading(false);
    }
  };
  const checkRelease = async (target: "official" | "test") => {
    if (updateBusy.current || !channel) return;
    updateBusy.current = true;
    setUpdateChecking(true);
    setNotes("");
    setPairWarning("");
    setLatestRelease(null);
    setUpdateMessage("");
    try {
      const endpoint = target === "test"
        ? "https://api.github.com/repos/yyyao8/Ownly-APK/releases?per_page=100"
        : "https://api.github.com/repos/yyyao8/Ownly-APK/releases/latest";
      const payload = await requestRelease(endpoint) as Release | Release[];
      if (target === "test" && channel === "test" && Array.isArray(payload)) {
        const next = refreshPair(payload, confirmedPair);
        if (next) {
          confirmedPair = next;
          setSwitchPair(next);
        } else {
          setPairWarning("未确认新的回退包，保留上次版本。");
        }
      }
      const release = target === "test"
        ? (Array.isArray(payload) ? normalTest(payload) : undefined)
        : (Array.isArray(payload) ? undefined : payload);
      if (!release) throw new Error("test release not found");
      const tag = release.tag_name?.trim();
      if("body" in release && typeof release.body==="string")setNotes(release.body.trim());
      if (!tag) throw new Error("missing release tag");
      const version = tag.replace(/^v/i, "");
      const installed = channel === "test" && isBeta(buildName)
        ? buildName : `${APP_VERSION}${channel === "test" ? "-test" : ""}`;
      if (target === channel && (target==="test"?compareBeta(version,installed)<=0:version===installed)) {
        setUpdateMessage("已是最新版本");
      } else {
        const apk = release.assets?.find((asset) => target==="test"?asset.name==="Ownly-v"+version+".apk" && asset.state==="uploaded" && Number(asset.size)>0 && asset.browser_download_url==="https://github.com/yyyao8/Ownly-APK/releases/download/"+tag+"/"+asset.name:asset.name?.toLowerCase().endsWith(".apk") && asset.browser_download_url);
        if (!apk?.browser_download_url) throw new Error("release has no APK");
        setLatestRelease({ version, url: apk.browser_download_url });
      }
    } catch {
      setUpdateMessage("检查失败，请检查网络");
    } finally {
      updateBusy.current = false;
      setUpdateChecking(false);
    }
  };
  const config = {
    profile: { title: "个人与设置", Icon: CircleUserRound, iconClassName: "text-[#3e7cb1]" },
    categories: { title: "分类管理", Icon: Tags, iconClassName: "text-[var(--amber)]" },
    reminders: { title: "提醒设置", Icon: Bell, iconClassName: "text-[var(--amber)]" },
    about: { title: "关于 Ownly", Icon: Info, iconClassName: "text-[var(--accent)]" },
  }[page];
  const accounts = activeAccounts(snapshot);
  const recordCount = (snapshot.records ?? []).length;
  const nextInstallment = snapshot.installments.items.find((i) => !i.paid);
  const noteClass = "text-sm leading-relaxed text-[var(--dim)]";
  return (
    <SubPage
      title={config.title}
      Icon={config.Icon}
      iconClassName={config.iconClassName}
      closing={closing}
      onBack={onBack}
      backLabel="返回我的"
    >
      <section aria-label={config.title} className="glass rounded-[var(--radius)] p-5">
        {page === "profile" ? (
          <>
            <ProfileAccount />
            <p className={noteClass}>
              在「我的」可管理账户与偏好。同步设置请进入同步中心，备份与恢复请进入备份中心，导入导出在「账户与偏好」。
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3 text-center">
              <div className="rounded-2xl bg-[var(--surface-alt)] px-3 py-3">
                <div className="font-[family-name:var(--font-ledger)] text-2xl font-semibold text-[var(--text)]">
                  {accounts.length}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--dim)]">资金账户</div>
              </div>
              <div className="rounded-2xl bg-[var(--surface-alt)] px-3 py-3">
                <div className="font-[family-name:var(--font-ledger)] text-2xl font-semibold text-[var(--text)]">
                  {recordCount}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--dim)]">记账流水</div>
              </div>
            </div>
          </>
        ) : null}
        {page === "categories" ? (
          <>
            <p className={noteClass}>
              现在记账用的是这套分类，自定义增删分类和换图标之后再做。
            </p>
            {(
              [
                { label: "支出分类", list: EXPENSE_CATEGORIES },
                { label: "收入分类", list: INCOME_CATEGORIES },
              ] as const
            ).map(({ label, list }) => (
              <div key={label} className="mt-4">
                <h3 className="text-sm font-semibold text-[var(--text)]">{label}</h3>
                <div className="mt-2 flex flex-wrap gap-2">
                  {list.map(({ name, Icon, color }) => (
                    <span
                      key={name}
                      className="flex items-center gap-1.5 rounded-full bg-[var(--surface-alt)] px-3 py-1.5 text-sm text-[var(--text)]"
                    >
                      <span
                        aria-hidden
                        className="flex h-5 w-5 items-center justify-center rounded-full"
                        style={{ backgroundColor: `${color}1f`, color }}
                      >
                        <Icon size={12} aria-hidden />
                      </span>
                      {name}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </>
        ) : null}
        {page === "reminders" ? (
          <>
            <p className={noteClass}>
              记账提醒、账单到期通知，功能之后再做。
            </p>
            {nextInstallment ? (
              <p className="mt-3 text-sm leading-relaxed text-[var(--text)]">
                下一笔分期：{nextInstallment.project} 第{nextInstallment.period}期，
                {nextInstallment.month.slice(0, 4)}年
                {Number(nextInstallment.month.slice(5, 7))}月25号还{" "}
                {fmt(nextInstallment.amount)}。
              </p>
            ) : (
              <p className="mt-3 text-sm leading-relaxed text-[var(--text)]">
                现在没有未还的分期。
              </p>
            )}
          </>
        ) : null}
        {page === "about" ? (
          <>
            <p className={noteClass}>
              Ownly 是你的个人账本：记账、账户余额、储蓄目标和分期都保存在手机本地。
            </p>
            <Feedback open={feedback} set={setFeedback}/>
            <div className="mt-4 flex items-center justify-between rounded-2xl bg-[var(--surface-alt)] px-4 py-3">
              <span className="text-sm text-[var(--dim)]">当前版本</span>
              <span className="text-sm font-semibold text-[var(--text)]">v{buildName || APP_VERSION}</span>
            </div>
            <button
              type="button"
              disabled={!channel || updateChecking || updateDownloading || updateInstalling}
              onClick={() => void checkRelease(channel ?? "official")}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--surface-alt)] px-4 py-3 text-sm font-semibold text-[var(--accent)] transition disabled:opacity-60"
            >
              <RefreshCw size={16} className={updateChecking ? "animate-spin" : ""} aria-hidden />
              {updateChecking ? "检查中…" : "检查更新"}
            </button>
            {latestRelease ? (
              <div role="status" className="mt-3 rounded-2xl bg-[var(--surface-alt)] p-4">
                <p className="text-sm text-[var(--text)]">发现新版本 v{latestRelease.version}</p>
                <button
                  type="button"
                  disabled={updateDownloading || updateInstalling}
                  onClick={() => void installRelease(latestRelease.url)}
                  className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-3 text-sm font-semibold text-white disabled:opacity-60"
                >
                  <Download size={16} aria-hidden />{updateDownloading ? "正在下载…" : updateInstalling ? "等待安装授权…" : "下载最新版"}
                </button>
              </div>
            ) : null}
            {channel === "official" ? (
              <button
                type="button"
                disabled={!channel || updateChecking || updateDownloading || updateInstalling}
                onClick={() => void checkRelease("test")}
                className="mt-2 flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--surface-alt)] px-4 py-3 text-sm font-semibold text-[var(--accent)] transition disabled:opacity-60"
              >
                下载测试版
              </button>
            ) : null}
            {channel === "test" && (
              <div className="mt-3 space-y-2">
                <button type="button" disabled className="flex w-full justify-between rounded-2xl bg-[var(--surface-alt)] px-4 py-3 text-sm text-[var(--dim)]">
                  <span>云端实验包</span><span>暂无安装包</span>
                </button>
                {switchPair.packages.map(pkg => (
                  <button
                    key={pkg.file}
                    type="button"
                    disabled={updateChecking || updateDownloading || updateInstalling}
                    onClick={() => void installRelease(
                      pkg.url, pkg.name,
                    )}
                    className="flex w-full flex-wrap items-center justify-between gap-1 rounded-2xl bg-[var(--accent-soft)] px-4 py-3 text-sm text-[var(--accent)] disabled:opacity-60"
                  >
                    <span className="flex items-center gap-2 font-semibold">
                      <Download size={16} aria-hidden />{pkg.name}
                    </span>
                    <span className="break-all text-xs tabular-nums">v{pkg.version}</span>
                  </button>
                ))}
              </div>
            )}
            {pairWarning && <p role="status" className="mt-2 text-xs text-[var(--dim)]">{pairWarning}</p>}
            {updateMessage ? <p role="status" className="mt-3 text-sm text-[var(--dim)]">{updateMessage}</p> : null}
            {packageName && updateDownloading && (
              <p className="mt-3 text-sm text-[var(--dim)]">正在下载{packageName}</p>
            )}
            {updateDownloading ? (
              <div className="mt-3" aria-live="polite">
                <div className="h-2 overflow-hidden rounded-full bg-[var(--border)]">
                  <div
                    className="h-full rounded-full bg-[var(--accent)] transition-[width]"
                    style={{ width: `${downloadPercent ?? 8}%` }}
                  />
                </div>
                <p className="mt-1 text-xs text-[var(--dim)]">
                  {downloadPercent === null ? "正在下载…" : `下载进度 ${downloadPercent}%`}
                </p>
              </div>
            ) : null}
            {notes&&<section aria-label="本次更新" className="mt-4 text-sm">
              <h3 className="font-semibold">本次更新</h3>
              <p className="mt-2 whitespace-pre-wrap break-words leading-relaxed text-[var(--dim)]">{notes}</p>
            </section>}
          </>
        ) : null}
      </section>
    </SubPage>
  );
}

// 二级页面「数据管理」: from 我的 entry card. 数据同步 / 备份与恢复 /
// 导入导出三项合并成这一个入口，点进来再分三部分，原来的说明和
// 刷新按钮都保留。备份与恢复 / 导入导出功能之后再做，如实写清。
function DataManageSection({
  Icon,
  iconClassName,
  title,
  children,
}: {
  Icon: LucideIcon;
  iconClassName: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="glass rounded-[var(--radius)] p-5">
      <h3 className="flex items-center gap-3 text-[15px] font-semibold leading-snug text-[var(--text)]">
        <span
          aria-hidden
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${iconClassName}`}
        >
          <Icon size={18} aria-hidden />
        </span>
        {title}
      </h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function DataManagePage({
  backup,
  fetchedAt,
  source,
  syncNote,
  refreshing,
  onRefresh,
  closing,
  onBack,
}: {
  backup:boolean;
  fetchedAt: string | null;
  source: "database" | "cache" | "local" | null;
  syncNote: string | null;
  refreshing: boolean;
  onRefresh: () => void;
  closing: boolean;
  onBack: () => void;
}) {
  const {account}=useBook();
  return (
    <SubPage
      title={backup?"备份中心":"同步中心"}
      Icon={Database}
      iconClassName="text-[var(--accent)]"
      closing={closing}
      onBack={onBack}
      backLabel="返回我的"
    >
      <div className="space-y-4">
        {account?<SyncPanel backup={backup}/>:!backup?<DataManageSection
          Icon={Database}
          iconClassName="bg-[var(--accent-soft)] text-[var(--accent)]"
          title="数据同步"
        >
          <SyncPanel />
          <p className="text-sm leading-relaxed text-[var(--dim)]">
            数据保存在手机本地，这里改动后会立即保存。
            <br />
            账本数据会在应用重启后保留在这台设备上。
            {fetchedAt ? (
              <>
                <br />
                上次读取：{fmtSyncTime(fetchedAt)}
                {source === "cache" ? "（显示上次保存的数据）" : ""}
              </>
            ) : null}
          </p>
          <button
            type="button"
            aria-label="刷新本地数据"
            disabled={refreshing}
            onClick={onRefresh}
            className="mt-4 flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            <RefreshCw
              size={15}
              aria-hidden
              className={refreshing ? "motion-safe:animate-spin" : undefined}
            />
            {refreshing ? "刷新中…" : "刷新"}
          </button>
          {syncNote ? (
            <p
              className="mt-3 rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-xs text-[var(--text)]"
              role="status"
            >
              {syncNote}
            </p>
          ) : null}
        </DataManageSection>:<>
        <DataManageSection
          Icon={Save}
          iconClassName="bg-[rgba(62,124,177,0.12)] text-[#3e7cb1]"
          title="备份与恢复"
        >
          <SyncPanel backup />
          <p className="text-sm leading-relaxed text-[var(--dim)]">
            登录后可查看最近两份云端历史。每个账号仅保留一份本机备份，下载或恢复时用替换前的账本更新。原本地账本保持独立。
            <br />
            卸载应用或清除应用数据会移除本地账本。
          </p>
        </DataManageSection>
        </>}
      </div>
    </SubPage>
  );
}

// 二级页面「隐藏显示」: from 我的 entry card. 先按四个菜单栏
// （总览 / 账户 / 记账 / 统计）上下排成列表，点其中一个弹出底部
// 弹窗，列出该菜单里所有可设置默认状态的卡片（带小眼睛的，加上
// 总览近月收入 / 分期欠款——这两张卡上不加小眼睛，只在这里设
// 默认），每项一个开关设置进入账本时的默认状态（开 = 默认显示、
// 睁眼；关 = 默认隐藏、闭眼）。改默认立刻生效并持久保存；平时在
// 各卡片上点小眼睛只改当次，不动这里的默认。账户页净资产 /
// 资金账户两卡带小眼睛，在这里设默认；记账 / 统计暂时没有可
// 设置的卡片，弹窗里显示空状态。弹窗列表区固定 6 行高
// （每行 h-16、容器 h-96），超出可上下滑动，不足 6 项也保持
// 这个高度。
type VisibilityEyeItem = {
  label: string;
  Icon: LucideIcon;
  iconClassName: string;
  eye: EyeState;
  // 备注小标签（如近月收入 / 分期欠款卡片上没有小眼睛，标「无小
  // 眼睛」和带小眼睛的卡片区分开）。
  badge?: string;
};

function VisibilityEyeRow({ label, Icon, iconClassName, eye, badge }: VisibilityEyeItem) {
  return (
    <div className="flex h-16 items-center gap-3">
      <span
        aria-hidden
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${iconClassName}`}
      >
        <Icon size={18} aria-hidden />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[15px] font-medium leading-snug text-[var(--text)]">
          <span className="truncate">{label}</span>
          {badge ? (
            <span className="shrink-0 rounded-full bg-[var(--amber-soft)] px-2 py-0.5 text-[11px] font-medium leading-none text-[#9a5b06]">
              {badge}
            </span>
          ) : null}
        </span>
        <span className="mt-0.5 block truncate text-xs leading-relaxed text-[var(--dim)]">
          {eye.defaultHidden ? "进入账本时默认隐藏" : "进入账本时默认显示"}
        </span>
      </span>
      <span
        aria-hidden
        className={
          eye.defaultHidden ? "shrink-0 text-[var(--dim)]" : "shrink-0 text-[var(--accent)]"
        }
      >
        {eye.defaultHidden ? <EyeOff size={18} /> : <Eye size={18} />}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={!eye.defaultHidden}
        aria-label={`${label}${badge ? `（${badge}）` : ""}默认显示`}
        onClick={() => eye.setDefaultHidden(!eye.defaultHidden)}
        className={`relative h-8 w-[3.25rem] shrink-0 rounded-full transition-colors duration-300 ${
          eye.defaultHidden ? "bg-[var(--surface-alt)]" : "bg-[var(--accent)]"
        }`}
      >
        <span
          aria-hidden
          className={`absolute left-1 top-1 h-6 w-6 rounded-full bg-white shadow transition-transform duration-300 ${
            eye.defaultHidden ? "" : "translate-x-5"
          }`}
        />
      </button>
    </div>
  );
}

function VisibilitySettingsPage({
  snapshot,
  netAssets,
  recentIncome,
  installmentDebt,
  assetOverview,
  monthCashflow,
  accountOverview,
  accountFunds,
  closing,
  onBack,
}: {
  snapshot: Snapshot;
  netAssets: EyeState;
  recentIncome: EyeState;
  installmentDebt: EyeState;
  assetOverview: EyeState;
  monthCashflow: EyeState;
  accountOverview: EyeState;
  accountFunds: EyeState;
  closing: boolean;
  onBack: () => void;
}) {
  const hidden=useHidden();
  const menus: {
    id: string;
    label: string;
    Icon: LucideIcon;
    iconClassName: string;
    items: VisibilityEyeItem[];
  }[] = [
    {
      id: "overview",
      label: "总览",
      Icon: LayoutDashboard,
      iconClassName: "bg-[rgba(62,124,177,0.12)] text-[#3e7cb1]",
      items: [
        {
          label: "净资产金额",
          Icon: Scale,
          iconClassName: "bg-[rgba(62,124,177,0.12)] text-[#3e7cb1]",
          eye: netAssets,
        },
        {
          label: "近月收入金额",
          Icon: TrendingUp,
          iconClassName: "bg-[var(--accent-soft)] text-[var(--accent)]",
          eye: recentIncome,
          badge: "无小眼睛",
        },
        {
          label: "分期欠款金额",
          Icon: CreditCard,
          iconClassName: "bg-[var(--clay-soft)] text-[var(--clay)]",
          eye: installmentDebt,
          badge: "无小眼睛",
        },
        {
          label: "资产概览金额",
          Icon: Wallet,
          iconClassName: "bg-[var(--accent-soft)] text-[var(--accent)]",
          eye: assetOverview,
        },
        {
          label: "本月收支金额",
          Icon: TrendingUp,
          iconClassName: "bg-[var(--amber-soft)] text-[var(--amber)]",
          eye: monthCashflow,
        },
      ],
    },
    {
      id: "savings",
      label: "账户",
      Icon: Landmark,
      iconClassName: "bg-[var(--accent-soft)] text-[var(--accent)]",
      items: [
        {
          label: "净资产金额",
          Icon: Landmark,
          iconClassName: "bg-[rgba(62,124,177,0.12)] text-[#3e7cb1]",
          eye: accountOverview,
        },
        {
          label: "资金账户余额",
          Icon: Wallet,
          iconClassName: "bg-[var(--accent-soft)] text-[var(--accent)]",
          eye: accountFunds,
        },
      ],
    },
    {
      id: "records",
      label: "记账",
      Icon: NotebookPen,
      iconClassName: "bg-[var(--amber-soft)] text-[var(--amber)]",
      items: [],
    },
    {
      id: "stats",
      label: "统计",
      Icon: ChartColumn,
      iconClassName: "bg-[var(--clay-soft)] text-[var(--clay)]",
      items: [],
    },
  ];
  const sheetState = useBottomSheet<string>();
  const openMenu = menus.find((menu) => menu.id === sheetState.sheet?.payload);
  return (
    <>
      <SubPage
        title="隐藏显示"
        Icon={Eye}
        iconClassName="text-[var(--accent)]"
        closing={closing}
        onBack={onBack}
        backLabel="返回我的"
      >
        <details className="glass mb-3 rounded-[var(--radius)] p-4 text-sm">
          <summary className="font-semibold">已隐藏流水（{snapshot.records?.filter(r=>hidden.ids.has(r.id)).length??0}）</summary>
          <p className="my-2 text-xs text-[var(--dim)]">仅影响当前账本在本机的流水列表，余额和统计不变。</p>
          {hidden.error&&<p role="alert">{hidden.error}</p>}
          {snapshot.records?.filter(r=>hidden.ids.has(r.id)).map(r=><div key={r.id} className="flex items-center justify-between gap-2 border-t border-[var(--border)] py-2">
            <span className="min-w-0 break-words">{r.date} · {r.category} · {r.type} {fmt(r.amount)}<br/>{r.note}</span>
            <button className="shrink-0 text-[var(--accent)]" onClick={()=>hidden.change(r.id,false)}>恢复</button>
          </div>)}
        </details>
        <section aria-label="隐藏显示" className="glass rounded-[var(--radius)] p-5">
          <p className="text-sm leading-relaxed text-[var(--dim)]">
            点一个菜单，设置它里面各卡片金额每次进入账本时默认是显示还是隐藏；平时点小眼睛只改当次，不改这里的默认。
          </p>
          <div className="mt-2 divide-y divide-[var(--border)]">
            {menus.map(({ id, label, Icon, iconClassName, items }) => (
              <button
                key={id}
                type="button"
                aria-label={`设置${label}隐藏显示默认状态`}
                onClick={() => sheetState.open(id)}
                className="flex w-full items-center gap-3 py-4 text-left"
              >
                <span
                  aria-hidden
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${iconClassName}`}
                >
                  <Icon size={20} aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-[family-name:var(--font-ledger)] text-lg font-semibold leading-snug text-[var(--text)]">
                    {label}
                  </span>
                  <span className="mt-0.5 block truncate text-xs leading-relaxed text-[var(--dim)]">
                    {items.length > 0
                      ? `${items.length} 项可设置：${items.map((item) => item.label).join("、")}`
                      : "暂时没有可设置的卡片"}
                  </span>
                </span>
                <ChevronRight size={18} aria-hidden className="shrink-0 text-[var(--dim)]" />
              </button>
            ))}
          </div>
        </section>
      </SubPage>
      {openMenu ? (
        <BottomSheet
          title={`${openMenu.label} · 隐藏显示`}
          closing={sheetState.closing}
          busy={false}
          onClose={() => sheetState.close()}
        >
          <div
            aria-label={`${openMenu.label}可设置隐藏显示的卡片`}
            className="record-scroll h-96 divide-y divide-[var(--border)] overflow-y-auto overscroll-contain"
          >
            {openMenu.items.length > 0 ? (
              openMenu.items.map((item) => <VisibilityEyeRow key={item.label} {...item} />)
            ) : (
              <div className="flex h-full flex-col items-center justify-center px-6 text-center">
                <EyeOff size={28} aria-hidden className="text-[var(--dim)]" />
                <p className="mt-3 text-sm font-medium text-[var(--text)]">
                  {openMenu.label}暂时没有可设置的卡片
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
                  以后卡片加上隐藏显示，会出现在这里设置默认状态。
                </p>
              </div>
            )}
          </div>
          <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
            设置进入账本时默认显示还是隐藏，改完立刻生效；平时点小眼睛只改当次。
            {openMenu.id === "overview"
              ? "近月收入、分期欠款卡片上没有小眼睛：默认隐藏时点进对应二级页看完退出，金额就会显示，本次查看内一直显示。"
              : null}
          </p>
        </BottomSheet>
      ) : null}
    </>
  );
}

// Next renewal date: advance the subscription date by whole cycles
// （每月 / 每年 / 每周 / 每季 / 每半年） until it lands after today.
// Returns null when the cycle wording is not one we can project.
function nextRenewal(startIso: string, cycle: string): string | null {
  const tomorrow=new Date(Date.parse(todayShanghai())+86400000).toISOString().slice(0,10);
  return due(startIso,cycle,tomorrow)||null;
}

function fmtDate(iso: string): string {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(iso);
  if (!m) return iso;
  return `${m[1]}年${Number(m[2])}月${Number(m[3])}日`;
}

function SubscriptionRow({
  item,
  onEdit,
  onToggleStatus,
  busy,
}: {
  item: SubscriptionItem;
  onEdit: (item: SubscriptionItem) => void;
  onToggleStatus: (item: SubscriptionItem) => void;
  busy: boolean;
}) {
  const cancelled = item.status === "已取消";
  const scheduled=useQueryClient().getQueryData<ApiResponse<typeof api,"getSnapshot">>(["finance-snapshot"])?.bills?.rules.find(r=>r.kind==="订阅"&&r.source===item.id&&r.enabled);
  const renewal = !cancelled ? scheduled?.next || (item.startDate ? nextRenewal(item.startDate,item.cycle) : null) : null;
  return (
    <li className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2 text-sm font-medium text-[var(--text)]">
          {item.name}
          {cancelled ? (
            <span className="rounded-full bg-[var(--clay-soft)] px-2 py-0.5 text-[11px] font-normal text-[var(--clay)]">
              已取消
            </span>
          ) : item.status ? (
            <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-normal text-[var(--accent)]">
              {item.status}
            </span>
          ) : null}
        </div>
        {item.startDate ? (
          <div className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
            {item.cycle} · 订阅于 {fmtDate(item.startDate)}
            {renewal ? (
              <>
                {" · "}下次续费 {fmtDate(renewal)}
              </>
            ) : null}
            {item.payMethod ? <>{` · ${item.payMethod}`}</> : null}
          </div>
        ) : null}
        {item.note ? (
          <div className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">{item.note}</div>
        ) : null}
        {item.id ? (
          <div className="mt-1.5 flex gap-2">
            <button
              type="button"
              aria-label={`编辑订阅 ${item.name}`}
              onClick={() => onEdit(item)}
              className="flex items-center gap-1 rounded-full border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--dim)]"
            >
              <Pencil size={12} aria-hidden />
              编辑
            </button>
            <button
              type="button"
              aria-label={
                cancelled ? `恢复订阅 ${item.name}` : `标记订阅 ${item.name} 已取消`
              }
              disabled={busy}
              onClick={() => onToggleStatus(item)}
              className="rounded-full border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--dim)] disabled:opacity-50"
            >
              {cancelled ? "恢复订阅" : "标记已取消"}
            </button>
          </div>
        ) : null}
      </div>
      <span className="shrink-0 font-[family-name:var(--font-ledger)] text-base font-medium text-[var(--text)]">
        {item.amount}
        {item.startDate ? (
          <span className="ml-1 text-xs font-normal text-[var(--dim)]">
            /{item.cycle.replace(/^每/, "")}
          </span>
        ) : null}
      </span>
    </li>
  );
}

// Add/edit one subscription, saved into the subscriptions table.
function SubscriptionEditForm({
  snapshot,initial,
  onClose,
}: {
  snapshot:Snapshot;
  initial: SubscriptionItem | null;
  onClose: () => void;
}) {
  const link=useLink(snapshot,"订阅",initial?.id);
  const monthHint = useMonthPlaceholder();
  const [name, setName] = useState(initial?.name ?? "");
  const [amountText, setAmountText] = useState(
    initial?.amountValue !== undefined ? String(initial.amountValue) : "",
  );
  const [currency, setCurrency] = useState(initial?.currency ?? "CNY");
  const [cycle, setCycle] = useState(initial?.cycle ?? "每月");
  const [startDate, setStartDate] = useState(initial?.startDate ?? "");
  const [payment, setPayment] = useState(initial?.payMethod ?? "");
  const [noteText, setNoteText] = useState(initial?.note ?? "");
  const [formError, setFormError] = useState<string | null>(null);
  const edit = useFinanceEdit((message) => {
    setFormError(message);
    if (message.startsWith("已保存")) onClose();
  });
  const save = () => {
    if (!name.trim()) {
      setFormError("订阅名称不能为空，填上名字再保存");
      return;
    }
    const amount = parseAmount(amountText);
    if (amount === null) {
      setFormError("金额要填不小于 0 的数字");
      return;
    }
    if (startDate.trim() !== "" && !/^\d{4}-\d{2}-\d{2}$/.test(startDate.trim())) {
      setFormError("订阅日期要填成 2026-11-27 这样的格式，或者空着");
      return;
    }
    const id = initial?.id ?? `SUB-${Date.now().toString(36).toUpperCase()}`;
    edit.mutate({command:link.command(id),rows:[
      {
        table: "subscriptions",
        id,
        fields: {
          name: name.trim(),
          amount,
          currency,
          cycle,
          startDate: startDate.trim(),
          payment: payment.trim(),
          status: initial?.status ?? "订阅中",
          note: noteText.trim(),
        },
      },
    ]});
  };
  const selectClass =
    "mt-1 w-full rounded-lg border border-[var(--border)] bg-white/70 px-3 py-2 text-sm text-[var(--text)] outline-none focus:border-[var(--accent)]";
  return (
    <div className="mt-4 rounded-xl bg-[var(--surface-alt)] p-4">
      <div className="grid grid-cols-2 gap-3">
        <FormField label="名称" value={name} onChange={setName} placeholder="比如 VIP" />
        <FormField label="金额" value={amountText} onChange={setAmountText} inputMode="decimal" />
        <label className="block">
          <span className="text-xs text-[var(--dim)]">币种</span>
          <select
            aria-label="币种"
            value={currency}
            onChange={(e) => setCurrency(e.target.value)}
            className={selectClass}
          >
            <option value="CNY">人民币 ¥</option>
            <option value="USD">美元 $</option>
          </select>
        </label>
        <label className="block">
          <span className="text-xs text-[var(--dim)]">周期</span>
          <select
            aria-label="周期"
            value={cycle}
            onChange={(e) => setCycle(e.target.value)}
            className={selectClass}
          >
            <option value="每周">每周</option>
            <option value="每月">每月</option>
            <option value="每季">每季</option>
            <option value="每半年">每半年</option>
            <option value="每年">每年</option>
          </select>
        </label>
        <FormField label="订阅日期" value={startDate} onChange={setStartDate} placeholder={monthHint + "，可空"} />
        <FormField label="付款方式" value={payment} onChange={setPayment} placeholder="可空" />
      </div>
      <div className="mt-3">
        <FormField label="备注" value={noteText} onChange={setNoteText} placeholder="可空" />
      </div>
      {link.controls}
      <SaveCancel saving={edit.isPending} onSave={save} onCancel={onClose} />
      <EditNote text={formError} />
    </div>
  );
}

// Subscriptions live below the installment blocks on the 分期 tab and
// come from the database's subscriptions table.
function SubscriptionsSection({ snapshot }: { snapshot: Snapshot }) {
  const subs = snapshot.subscriptions;
  const [formItem, setFormItem] = useState<SubscriptionItem | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  useBackDismiss(formOpen, () => setFormOpen(false));
  const [editNote, setEditNote] = useState<string | null>(null);
  const edit = useFinanceEdit(setEditNote);
  const toggleStatus = (item: SubscriptionItem) => {
    if (!item.id) return;
    edit.mutate([
      {
        table: "subscriptions",
        id: item.id,
        fields: { status: item.status === "已取消" ? "订阅中" : "已取消" },
      },
    ]);
  };
  return (
    <section aria-label="订阅" className="glass card-press rounded-[var(--radius)] p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-[family-name:var(--font-ledger)] text-lg font-semibold text-[var(--text)]">
          订阅
        </h2>
        <EditButton
          label="新增订阅"
          icon="plus"
          onClick={() => {
            setFormItem(null);
            setFormOpen((v) => !v);
          }}
        />
      </div>
      {subs === undefined ? (
        <p className="text-sm leading-relaxed text-[var(--dim)]">
          数据库里还没读到订阅，点一下「刷新」再看看。
        </p>
      ) : subs.length === 0 ? (
        <p className="text-sm leading-relaxed text-[var(--dim)]">
          还没有订阅记录，点「新增」记下第一个吧。
        </p>
      ) : (
        <ul className="space-y-4">
          {subs.map((item, i) => (
            <SubscriptionRow
              key={`${item.name}-${i}`}
              item={item}
              busy={edit.isPending}
              onEdit={(it) => {
                setFormItem(it);
                setFormOpen(true);
              }}
              onToggleStatus={toggleStatus}
            />
          ))}
        </ul>
      )}
      {formOpen ? (
        <SubscriptionEditForm snapshot={snapshot}
          key={formItem?.id ?? "new"}
          initial={formItem}
          onClose={() => setFormOpen(false)}
        />
      ) : null}
      <EditNote text={editNote} />
    </section>
  );
}

// "2026-11" -> "26.11", the compact month label the user asked for in
// the month switcher.
function shortMonth(month: string): string {
  return month.slice(2).replace("-", ".");
}

// 账户选择气泡框：记一笔弹窗里金额右边那个「账户」框、账户管理
// 里的默认账户都用它。气泡盖在弹窗上层，展开像被吐出来、收起
// 像被吸回去（和选日期气泡同一套动画）；点气泡外面只收气泡，
// 弹窗不动。
function AccountBubbleSelect({
  label,
  accounts,
  valueId,
  onPick,
  compactLabel,
  allowNone = false,
  onPickNone,
}: {
  label: string;
  compactLabel?: string;
  accounts: AccountItem[];
  valueId: string | null;
  onPick: (id: string) => void;
  // 储蓄目标可以不关联账户：气泡顶部多一个「不关联账户」，
  // valueId 为 null 时就显示它，不自动落到第一个账户。
  allowNone?: boolean;
  onPickNone?: () => void;
}) {
  const bubble = useBubble();
  const trigger=useRef<HTMLButtonElement>(null);
  const menu=useRef<HTMLDivElement>(null);
  const bounds=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{
    if(!bubble.mounted)return;
    const button=trigger.current!,panel=menu.current!,frame=bounds.current!;
    const vv = window.visualViewport;
    const sheet = button.closest<HTMLElement>('[role="dialog"]');
    const content = sheet?.firstElementChild as HTMLElement | undefined;
    const padding = content?.style.paddingBottom ?? "";
    const base = content ? parseFloat(getComputedStyle(content).paddingBottom) || 0 : 0;
    let extra = 0;
    function place() {
      let anchor = button.getBoundingClientRect();
      const inset = getComputedStyle(frame);
      const margin = (v: string) => Math.max(16, parseFloat(v) || 0);
      const left = (vv?.offsetLeft ?? 0) + margin(inset.paddingLeft);
      const top = (vv?.offsetTop ?? 0) + margin(inset.paddingTop);
      const right = (vv?.offsetLeft ?? 0) + (vv?.width ?? innerWidth) - margin(inset.paddingRight);
      const bottom = (vv?.offsetTop ?? 0) + (vv?.height ?? innerHeight) - margin(inset.paddingBottom);
      const width = Math.max(0, Math.min(Math.max(anchor.width, 264), right - left));
      const x = Math.max(left, Math.min(anchor.right - width, right - width));
      const gap = 9;
      const desired = Math.min(160, (bottom - top) * 0.42);
      if (sheet && content) {
        // Keep the trigger in view even when the keyboard shortens the visual viewport.
        const room = anchor.top - Math.max(top, sheet.getBoundingClientRect().top);
        const shift = Math.floor(Math.min(room, desired + gap + anchor.bottom - bottom));
        if (shift > 0) {
          const missing = shift - (sheet.scrollHeight - sheet.clientHeight - sheet.scrollTop);
          if (missing > 0) {
            extra += Math.ceil(missing);
            content.style.paddingBottom = base + extra + "px";
          }
          anchor = button.getBoundingClientRect();
          sheet.scrollTop += Math.min(shift, Math.max(0, Math.ceil(desired + gap + anchor.bottom - bottom)));
          anchor = button.getBoundingClientRect();
        }
      }
      const y = Math.max(top, anchor.bottom + gap);
      const max = Math.max(0, Math.min(224, bottom - y));
      const tip = Math.min(width - 18, Math.max(18, anchor.right - 18 - x));
      Object.assign(panel.style, {
        width: width + "px", left: x + "px", top: y + "px",
        transformOrigin: tip + "px top",
      });
      panel.style.setProperty("--tip", tip + "px");
      panel.style.setProperty("--menu-height", max + "px");
    }
    place();
    const raf = requestAnimationFrame(place);
    window.addEventListener("resize", place);
    sheet?.addEventListener("scroll", place);
    sheet?.addEventListener("animationend", place);
    vv?.addEventListener("resize", place);
    vv?.addEventListener("scroll", place);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", place);
      sheet?.removeEventListener("scroll", place);
      sheet?.removeEventListener("animationend", place);
      vv?.removeEventListener("resize", place);
      vv?.removeEventListener("scroll", place);
      if (content && extra) content.style.paddingBottom = padding;
    };
  },[bubble.mounted]);
  const selected =
    accounts.find((a) => a.id === valueId) ??
    (allowNone ? null : (accounts[0] ?? null));
  const selectedIndex = selected ? accounts.indexOf(selected) : 0;
  return (
    <div className="block min-w-0">
      {!compactLabel && <span className="text-xs text-[var(--dim)]">{label}</span>}
      <div className={compactLabel ? "relative" : "relative mt-1"}>
        <button ref={trigger}
          type="button"
          aria-label={`${label}，当前${selected?.name ?? (allowNone ? "不关联账户" : "未选")}，点击选择`}
          aria-haspopup="true"
          aria-expanded={bubble.expanded}
          onClick={() => bubble.toggle()}
          className={compactLabel ? "flex h-10 w-full items-center gap-1 rounded-xl bg-white/70 px-2 text-[13px] max-[350px]:gap-0.5 max-[350px]:px-1 max-[350px]:text-xs text-[var(--text)]" : "flex w-full items-center gap-1.5 rounded-lg border border-[var(--border)] bg-white/70 px-2.5 py-2 text-sm max-[360px]:gap-1 max-[360px]:px-1.5 max-[360px]:text-xs max-[360px]:leading-5 text-[var(--text)]"}
        >
          {compactLabel ? <span className="shrink-0 text-[var(--dim)]">{compactLabel} ·</span> : selected ? (
            <span
              aria-hidden
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: accountColor(selected, selectedIndex) }}
            />
          ) : null}
          <span className={compactLabel ? "min-w-0 flex-1 truncate text-left" : "min-w-0 flex-1 break-all text-left"}>
            {selected?.name ?? (allowNone ? "不关联账户" : "选账户")}
          </span>
          <ChevronDown
            size={14}
            aria-hidden
            className={`shrink-0 text-[var(--dim)] transition-transform duration-300 ${bubble.expanded ? "rotate-180" : ""}`}
          />
        </button>
        {bubble.mounted ? createPortal(
          <>
            <div
              aria-hidden
              ref={bounds} className="account-shade fixed inset-0 z-[60] touch-none"
              onClick={() => bubble.close()}
            />
            <div
              role="listbox"
              aria-label={label}
              ref={menu}
              className={"account-options fixed z-[61] "+(bubble.closing ? "popover-closing" : "popover-in")}
            >
              <span aria-hidden className="account-tip absolute z-10 size-3.5 rotate-45 bg-white/95"/>
              <div className="record-scroll max-h-[var(--menu-height)] overflow-y-auto overscroll-contain rounded-2xl border border-white/70 bg-white/95 p-1.5 shadow-[0_16px_40px_rgba(43,38,32,0.18)] backdrop-blur-xl">
                {allowNone ? (
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected === null}
                    aria-label="不关联账户，自己填已攒金额"
                    onClick={() => {
                      onPickNone?.();
                      bubble.close();
                    }}
                    className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm ${
                      selected === null
                        ? "bg-[var(--accent-soft)] font-semibold text-[var(--text)]"
                        : "text-[var(--text)]"
                    }`}
                  >
                    <span
                      aria-hidden
                      className="h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--surface-alt)]"
                    />
                    <span className="min-w-0 flex-1 truncate">不关联账户</span>
                    <span className="shrink-0 text-xs text-[var(--dim)]">
                      自己填已攒
                    </span>
                    {selected === null ? (
                      <Check size={15} aria-hidden className="shrink-0 text-[var(--accent)]" />
                    ) : null}
                  </button>
                ) : null}
                {accounts.length === 0 ? (
                  <p className="px-2.5 py-2 text-xs text-[var(--dim)]">
                    还没有存钱地，去账户管理里加一个。
                  </p>
                ) : (
                  accounts.map((a, i) => {
                    const active = selected?.id === a.id;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        role="option"
                        aria-selected={active}
                        aria-label={`选择账户 ${a.name}，余额 ${fmt(accountBalance(a))}`}
                        onClick={() => {
                          onPick(a.id);
                          bubble.close();
                        }}
                        className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm ${
                          active
                            ? "bg-[var(--accent-soft)] font-semibold text-[var(--text)]"
                            : "text-[var(--text)]"
                        }`}
                      >
                        <span
                          aria-hidden
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: accountColor(a, i) }}
                        />
                        <span className="min-w-0 flex-1 break-all">{a.name}</span>
                        {a.isDefaultExpense && a.isDefaultIncome ? (
                          <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] text-[var(--accent)]">
                            默认
                          </span>
                        ) : a.isDefaultExpense ? (
                          <span className="shrink-0 rounded-full bg-[var(--clay-soft)] px-1.5 py-0.5 text-[10px] text-[var(--clay)]">
                            默认支出
                          </span>
                        ) : a.isDefaultIncome ? (
                          <span className="shrink-0 rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] text-[var(--accent)]">
                            默认收入
                          </span>
                        ) : null}
                        <span className="max-w-[35%] break-all text-xs tabular-nums text-[var(--dim)]">
                          {fmt(accountBalance(a))}
                        </span>
                        {active ? (
                          <Check size={15} aria-hidden className="shrink-0 text-[var(--accent)]" />
                        ) : null}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </>,document.body
        ) : null}
      </div>
    </div>
  );
}

type TrendPeriod = "day" | "month" | "year";

// 某个存钱地在某天结束时的余额：起始日期前一天是起始余额本身
// （2026-11 月末那个数），再往前还没有这个账户（null，线不画）；
// 起始日期起按流水逐日加减，转账两边都算。
function accountBalanceAt(
  snapshot: Snapshot,
  account: AccountItem,
  date: string,
): number | null {
  const openingDate = account.openingDate ?? null;
  if (openingDate && date < addDays(openingDate, -1)) return null;
  let balance = account.openingBalance ?? 0;
  for (const r of snapshot.records ?? []) {
    if (r.date > date) continue;
    if (openingDate && r.date < openingDate) continue;
    if (r.type === "支出" && r.accountId === account.id) balance -= r.amount;
    else if (r.type === "收入" && r.accountId === account.id) balance += r.amount;
    else if (r.type === "校准" && r.accountId === account.id) {
      balance += r.category === "校准调减" ? -r.amount : r.amount;
    } else if (r.type === "转账") {
      if (r.accountId === account.id) balance -= r.amount;
      if (r.toAccountId === account.id) balance += r.amount;
    }
  }
  return Math.round(balance * 100) / 100;
}

// 资产走势折线图（2026-12-22 大改版）：每个存钱地一条线 + 一条
// 总额线，图例颜色对应、点图例可以藏起/显示那条线；日（近30天
// 逐日）/月（近12个月月末）/年（近5年年末）切换。余额全部由
// 起始余额 + 流水推算，记一笔图就跟着动。
function AssetsSection({
  snapshot,
  onManage,
}: {
  snapshot: Snapshot;
  onManage: () => void;
}) {
  const accounts = activeAccounts(snapshot);
  const [period, setPeriod] = useState<TrendPeriod>("day");
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  const today = todayShanghai();

  const manageButton = (
    <button
      type="button"
      aria-label="管理账户，改名新增删除排序和默认账户"
      onClick={onManage}
      className="flex shrink-0 items-center gap-1 rounded-full border border-[var(--border)] px-2.5 py-1 text-xs text-[var(--dim)]"
    >
      <Settings2 size={13} aria-hidden />
      管理账户
    </button>
  );

  if (accounts.length === 0) {
    return (
      <section aria-label="资产走势" className="glass card-press rounded-[var(--radius)] p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="font-[family-name:var(--font-ledger)] text-lg font-semibold text-[var(--text)]">
            资产走势
          </h2>
          {manageButton}
        </div>
        <p className="text-sm text-[var(--dim)]">
          还没有存钱地。点「管理账户」加一个（比如工商银行、微信零钱），填上现在的余额，这里就会画出走势。
        </p>
      </section>
    );
  }

  // 时间点：日=近30天逐日（不早于最早起始日期前一天），
  // 月=近12个月的月末（本月到今天），年=近5年的年末（今年到今天）。
  const earliestOpening = accounts
    .map((a) => a.openingDate)
    .filter((d): d is string => Boolean(d))
    .sort()[0];
  let points: string[] = [];
  if (period === "day") {
    let start = addDays(today, -29);
    if (earliestOpening) {
      const floor = addDays(earliestOpening, -1);
      if (start < floor) start = floor;
    }
    for (let d = start; d <= today; d = addDays(d, 1)) points.push(d);
    if (points.length === 0) points = [today];
  } else if (period === "month") {
    const thisMonth = today.slice(0, 7);
    for (let i = 11; i >= 0; i--) {
      const m = monthKeyAdd(thisMonth, -i);
      const [y = 1970, mm = 1] = m.split("-").map(Number);
      const lastDay = new Date(Date.UTC(y, mm, 0)).getUTCDate();
      const end = `${m}-${String(lastDay).padStart(2, "0")}`;
      points.push(end > today ? today : end);
    }
  } else {
    const thisYear = Number(today.slice(0, 4));
    for (let i = 4; i >= 0; i--) {
      const end = `${thisYear - i}-12-31`;
      points.push(end > today ? today : end);
    }
  }

  type Series = {
    id: string;
    name: string;
    color: string;
    width: number;
    values: (number | null)[];
    current: number;
  };
  const accountSeries: Series[] = accounts.map((a, i) => ({
    id: a.id,
    name: a.name,
    color: accountColor(a, i),
    width: 1.8,
    values: points.map((d) => accountBalanceAt(snapshot, a, d)),
    current: accountBalance(a),
  }));
  const totalSeries: Series = {
    id: "__total",
    name: "总额",
    color: "#211d16",
    width: 2.8,
    values: points.map((_, pi) => {
      let sum = 0;
      let any = false;
      for (const s of accountSeries) {
        const v = s.values[pi];
        if (v !== null && v !== undefined) {
          sum += v;
          any = true;
        }
      }
      return any ? Math.round(sum * 100) / 100 : null;
    }),
    current: Math.round(accounts.reduce((sum, a) => sum + accountBalance(a), 0) * 100) / 100,
  };
  const allSeries = [totalSeries, ...accountSeries];
  const visible = allSeries.filter((s) => !hiddenIds.has(s.id));

  const flat = visible.flatMap((s) =>
    s.values.filter((v): v is number => v !== null),
  );
  let min = flat.length > 0 ? Math.min(...flat) : 0;
  let max = flat.length > 0 ? Math.max(...flat) : 1;
  if (max - min < 1) {
    max += 0.5;
    min -= 0.5;
  }
  const padY = (max - min) * 0.12;
  min -= padY;
  max += padY;

  const W = 340;
  const H = 190;
  const PL = 6;
  const PR = 6;
  const PT = 12;
  const PB = 24;
  const x = (i: number) =>
    points.length <= 1 ? W / 2 : PL + (i / (points.length - 1)) * (W - PL - PR);
  const y = (v: number) => PT + (1 - (v - min) / (max - min)) * (H - PT - PB);
  const pathFor = (values: (number | null)[]): string => {
    let d = "";
    let pen = false;
    values.forEach((v, i) => {
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)} `;
      pen = true;
    });
    return d.trim();
  };
  const xLabel = (date: string) =>
    period === "year"
      ? `${date.slice(0, 4)}年`
      : period === "month"
        ? `${Number(date.slice(5, 7))}月`
        : `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  const gridValues = [max - padY, (min + max) / 2, min + padY];
  const toggleSeries = (id: string) =>
    setHiddenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <section aria-label="资产走势" className="glass card-press rounded-[var(--radius)] p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-[family-name:var(--font-ledger)] text-lg font-semibold text-[var(--text)]">
          资产走势
        </h2>
        {manageButton}
      </div>
      <div
        className="mb-3 grid grid-cols-3 gap-1 rounded-full border border-[var(--border)] bg-white/60 p-1"
        role="group"
        aria-label="走势时间范围"
      >
        {(
          [
            ["day", "日"],
            ["month", "月"],
            ["year", "年"],
          ] as [TrendPeriod, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-label={`按${label}看走势`}
            aria-pressed={period === key}
            onClick={() => setPeriod(key)}
            className={
              period === key
                ? "rounded-full bg-[var(--accent)] py-1.5 text-sm font-semibold text-white transition-colors duration-300"
                : "rounded-full py-1.5 text-sm text-[var(--dim)] transition-colors duration-300"
            }
          >
            {label}
          </button>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label={`资产走势折线图，${period === "day" ? "近30天逐日" : period === "month" ? "近12个月月末" : "近5年年末"}：${allSeries
          .map((s) => `${s.name}现在 ${fmt(s.current)}`)
          .join("；")}`}
      >
        {gridValues.map((gv, i) => (
          <g key={i}>
            <line
              x1={PL}
              x2={W - PR}
              y1={y(gv)}
              y2={y(gv)}
              stroke="var(--border)"
              strokeWidth="1"
              strokeDasharray="3 4"
            />
            <text x={PL + 2} y={y(gv) - 3} fontSize="9" fill="var(--dim)">
              {fmt(Math.round(gv))}
            </text>
          </g>
        ))}
        {visible.map((s) => (
          <g key={s.id}>
            <path
              d={pathFor(s.values)}
              fill="none"
              stroke={s.color}
              strokeWidth={s.width}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
            {s.values.map((v, i) =>
              v !== null &&
              (points.length <= 2 ||
                i === s.values.length - 1 ||
                s.values[i - 1] === null ||
                s.values[i + 1] === null ||
                s.values[i + 1] === undefined) ? (
                <circle key={i} cx={x(i)} cy={y(v)} r={s.id === "__total" ? 3.2 : 2.4} fill={s.color} />
              ) : null,
            )}
          </g>
        ))}
        {[0, Math.floor((points.length - 1) / 2), points.length - 1]
          .filter((v, i, arr) => arr.indexOf(v) === i)
          .map((i) => {
            const date = points[i];
            if (!date) return null;
            return (
              <text
                key={i}
                x={x(i)}
                y={H - 6}
                fontSize="10"
                fill="var(--dim)"
                textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"}
              >
                {xLabel(date)}
              </text>
            );
          })}
      </svg>
      <ul className="mt-2 space-y-1" aria-label="图例，点一下藏起或显示那条线">
        {allSeries.map((s) => {
          const hidden = hiddenIds.has(s.id);
          return (
            <li key={s.id}>
              <button
                type="button"
                aria-label={`${hidden ? "显示" : "藏起"}${s.name}的线，现在 ${fmt(s.current)}`}
                aria-pressed={!hidden}
                onClick={() => toggleSeries(s.id)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left ${hidden ? "opacity-40" : ""}`}
              >
                <span
                  aria-hidden
                  className="h-[3px] w-5 shrink-0 rounded-full"
                  style={{ backgroundColor: s.color }}
                />
                <span
                  className={`min-w-0 flex-1 truncate text-sm text-[var(--text)] ${s.id === "__total" ? "font-semibold" : ""}`}
                >
                  {s.name}
                </span>
                <span
                  className={`font-[family-name:var(--font-ledger)] text-[15px] tabular-nums text-[var(--text)] ${s.id === "__total" ? "font-semibold" : ""}`}
                >
                  {fmt(s.current)}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {earliestOpening ? (
        <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
          起始余额截至 {addDays(earliestOpening, -1)}，之后每天的余额按记账流水推算；没选账户的旧流水不算进余额。
        </p>
      ) : null}
    </section>
  );
}

const ACCOUNT_TYPES = ["银行卡", "微信", "支付宝", "现金", "其他"] as const;

// 旧账户已经记了类型（储蓄/支付/理财/银行/定期）就原样保留，
// 表单里多一个对应选项，不会被新选项覆盖；没记的按名字猜。
function inferAccountType(account: AccountItem | null): string {
  if (account?.type) return account.type;
  const name = account?.name ?? "";
  if (name.includes("微信")) return "微信";
  if (name.includes("支付宝")) return "支付宝";
  if (name.includes("现金")) return "现金";
  if (name.includes("银行") || name.includes("工商") || name.includes("宁波")) {
    return "银行卡";
  }
  return "其他";
}

// 新增/编辑一个存钱地：名字、类型、起始余额、起始日期。起始日期
// 那天起（含）的流水才往余额上加减，之前的已经含在起始余额里。
function AccountEditForm({
  snapshot,
  account,
  onClose,
  onBusyChange,
}: {
  snapshot: Snapshot;
  account: AccountItem | null;
  onClose: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const accounts = activeAccounts(snapshot);
  const [name, setName] = useState(account?.name ?? "");
  const [accountType, setAccountType] = useState(() => inferAccountType(account));
  const [balanceText, setBalanceText] = useState(
    account ? String(account.openingBalance ?? 0) : "",
  );
  const [openingDate, setOpeningDate] = useState(
    account?.openingDate ?? todayShanghai(),
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useBackDismiss(confirmDelete, () => setConfirmDelete(false));
  const edit = useFinanceEdit((message) => {
    setFormError(message);
    if (message.startsWith("已保存")) onClose();
  });
  const save = () => {
    if (!name.trim()) {
      setFormError("账户名字不能为空");
      return;
    }
    const cleaned = balanceText.trim().replace(/[,，¥\s]/g, "");
    const openingBalance = cleaned === "" ? 0 : Number(cleaned);
    if (!Number.isFinite(openingBalance)) {
      setFormError("起始余额要填一个数字，可以是负数");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(openingDate.trim())) {
      setFormError("起始日期要填成 2026-12-01 这样的格式");
      return;
    }
    const id =
      account?.id ??
      `ACC-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    edit.mutate([
      {
        table: "accounts",
        id,
        fields: {
          name: name.trim(),
          type: accountType,
          openingBalance: Math.round(openingBalance * 100) / 100,
          openingDate: openingDate.trim(),
          sortOrder: account?.sortOrder ?? accounts.length,
          color:
            account?.color ??
            ACCOUNT_COLORS[accounts.length % ACCOUNT_COLORS.length] ??
            "#1d5c4d",
          archived: 0,
        },
      },
    ]);
  };
  const remove = () => {
    if (!account) return;
    if (accounts.length <= 1) {
      setFormError("至少留一个存钱地，这个不能删");
      return;
    }
    edit.mutate([{ table: "accounts", id: account.id, fields: { archived: 1 } }]);
  };
  useEffect(() => {
    onBusyChange?.(edit.isPending);
  }, [edit.isPending, onBusyChange]);
  return (
    <div>
      <FormField label="账户名字" value={name} onChange={setName} placeholder="比如 工商银行" />
      <div className="mt-3">
        <span className="text-xs text-[var(--dim)]">账户类型</span>
        <div className="mt-1.5 flex flex-wrap gap-1.5" role="group" aria-label="选择账户类型">
          {[
            ...((ACCOUNT_TYPES as readonly string[]).includes(accountType)
              ? []
              : [accountType]),
            ...ACCOUNT_TYPES,
          ].map((t) => {
            const active = accountType === t;
            return (
              <button
                key={t}
                type="button"
                aria-label={`账户类型 ${t}`}
                aria-pressed={active}
                onClick={() => setAccountType(t)}
                className={
                  active
                    ? "rounded-full bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors duration-300"
                    : "rounded-full border border-[var(--border)] bg-white/50 px-3.5 py-1.5 text-xs text-[var(--dim)] transition-colors duration-300"
                }
              >
                {t}
              </button>
            );
          })}
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <FormField
          label="起始余额（元）"
          value={balanceText}
          onChange={setBalanceText}
          inputMode="decimal"
          placeholder="比如 123.45"
        />
        <FormField label="起始日期" value={openingDate} onChange={setOpeningDate} type="date" />
      </div>
      <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
        起始日期那天起记的账才往这个余额上加减；改起始余额就是校准这个账户的起点。
      </p>
      <SaveCancel
        saving={edit.isPending}
        onSave={save}
        onCancel={onClose}
        saveLabel={account ? "保存修改" : "加这个账户"}
      />
      {account ? (
        confirmDelete ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs text-[var(--clay)]">
              确定删掉「{account.name}」？它的余额不再计入总资产，历史流水还显示这个名字。
            </span>
            <button
              type="button"
              aria-label={`确定删除账户 ${account.name}`}
              disabled={edit.isPending}
              onClick={remove}
              className="flex items-center gap-1 rounded-full bg-[var(--clay)] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
            >
              <Trash2 size={13} aria-hidden />
              确定删除
            </button>
            <button
              type="button"
              aria-label="取消删除账户"
              disabled={edit.isPending}
              onClick={() => setConfirmDelete(false)}
              className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--dim)] disabled:opacity-50"
            >
              先不删
            </button>
          </div>
        ) : (
          <button
            type="button"
            aria-label={`删除账户 ${account.name}`}
            disabled={edit.isPending}
            onClick={() => setConfirmDelete(true)}
            className="mt-3 flex items-center gap-1 rounded-full border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--clay)] disabled:opacity-50"
          >
            <Trash2 size={13} aria-hidden />
            删除这个账户
          </button>
        )
      ) : null}
      <EditNote text={formError} />
    </div>
  );
}

// 二级页「账户管理」：默认支出/收入账户、存钱地改名新增删除排序。
// 入口在账户页资产走势卡和我的页。
function AccountManagePage({
  snapshot,
  closing,
  onBack,
}: {
  snapshot: Snapshot;
  closing: boolean;
  onBack: () => void;
}) {
  const accounts = activeAccounts(snapshot);
  const sheet = useBottomSheet<AccountItem | null>();
  const [note, setNote] = useState<string | null>(null);
  const edit = useFinanceEdit((message) => setNote(message));
  const setDefault = (type: "支出" | "收入", id: string) => {
    const flag = type === "支出" ? "isDefaultExpense" : "isDefaultIncome";
    edit.mutate(
      accounts.map((a) => ({
        table: "accounts" as const,
        id: a.id,
        fields: { [flag]: a.id === id ? 1 : 0 },
      })),
    );
  };
  const skipClick = useRef(false);
  const cancelDrag = useRef<(() => void) | undefined>(undefined);
  const order = JSON.stringify(accounts.map((a) => a.id));
  useLayoutEffect(() => () => cancelDrag.current?.(), [order, closing, edit.isPending]);
  const move = (index: number, target: number) => {
    if (edit.isPending || target === index || target < 0 || target >= accounts.length) return;
    const next = [...accounts];
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(target, 0, moved);
    // Legacy ledgers without explicit defaults use the first active account.
    // Preserve that choice if the first row changes.
    const first = accounts[0];
    const pinExpense = next[0] !== first && !accounts.some((a) => a.isDefaultExpense);
    const pinIncome = next[0] !== first && !accounts.some((a) => a.isDefaultIncome);
    const rows: EditRow[] = next.map((a, sortOrder) => ({
      table: "accounts",
      id: a.id,
      fields: {
        sortOrder,
        ...(a === first && pinExpense ? { isDefaultExpense: 1 } : {}),
        ...(a === first && pinIncome ? { isDefaultIncome: 1 } : {}),
      },
    }));
    edit.mutate(rows, {
      onSuccess: () => setNote(`${moved.name} 已移至第 ${target + 1} 位`),
    });
  };
  return (
    <SubPage
      title="账户管理"
      Icon={Landmark}
      iconClassName="text-[var(--accent)]"
      closing={closing}
      onBack={onBack}
      backLabel="返回"
    >
      <div className="space-y-4">
        <section aria-label="默认账户" className="glass rounded-[var(--radius)] p-4">
          <h3 className="text-sm font-medium text-[var(--dim)]">
            默认账户
          </h3>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <AccountBubbleSelect
              compactLabel="支出" label="默认支出账户"
              accounts={accounts}
              valueId={defaultAccount(snapshot, "支出")?.id ?? null}
              onPick={(id) => setDefault("支出", id)}
            />
            <AccountBubbleSelect
              compactLabel="收入" label="默认收入账户"
              accounts={accounts}
              valueId={defaultAccount(snapshot, "收入")?.id ?? null}
              onPick={(id) => setDefault("收入", id)}
            />
          </div>
        </section>
        <section aria-label="存钱账户" className="glass rounded-[var(--radius)] p-4">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-medium text-[var(--dim)]">
              存钱账户
            </h3>
            <EditButton label="新增账户" icon="plus" popupOpen={sheet.sheet !== null} onClick={() => sheet.open(null)} />
          </div>
          {accounts.length === 0 ? (
            <p className="mt-3 text-sm text-[var(--dim)]">还没有存钱账户，点「新增」加第一个。</p>
          ) : (
            <ul className="mt-2 divide-y divide-[var(--border)]" aria-label="资金账户">
              {accounts.map((a, i) => {
                const date = a.openingDate?.match(/^\d{4}-\d{2}-\d{2}$/)
                  ? a.openingDate.slice(2).replaceAll("-", ".") : "";
                const balance = fmt(accountBalance(a));
                const expense = defaultAccount(snapshot, "支出")?.id === a.id;
                const income = defaultAccount(snapshot, "收入")?.id === a.id;
                const label = [a.name, a.type, date, balance].filter(Boolean).join(" · ");
                return (
                  <li key={a.id}>
                    <button
                      type="button"
                      aria-label={`编辑账户 ${a.name}`}
                      aria-description={`${date ? "起始 " + date + "，" : ""}余额 ${balance}，第 ${i + 1} 项。长按拖动或按 Alt 加上下方向键排序。`}
                      aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
                      aria-haspopup="dialog"
                      title={label}
                      className="account-sort-row relative flex h-[60px] w-full select-none items-center gap-2 whitespace-nowrap text-left text-sm text-[var(--text)]"
                      onContextMenu={(e) => e.preventDefault()}
                      onPointerDown={(e) => {
                        if (!e.isPrimary || e.button !== 0) return;
                        cancelDrag.current?.();
                        skipClick.current = false;
                        if (edit.isPending || accounts.length < 2) return;
                        cancelDrag.current = startAccountDrag(
                          e.currentTarget, e.nativeEvent, i,
                          () => { skipClick.current = true; },
                          (to) => move(i, to),
                        );
                      }}
                      onClick={(e) => {
                        if (e.detail !== 0 && skipClick.current) return;
                        sheet.open(a);
                      }}
                      onKeyDown={(e) => {
                        if (!e.altKey || !["ArrowUp", "ArrowDown"].includes(e.key)) return;
                        e.preventDefault();
                        cancelDrag.current?.();
                        if (!e.repeat) move(i, i + (e.key === "ArrowUp" ? -1 : 1));
                      }}
                    >
                      <span
                        aria-hidden
                        className="size-3 shrink-0 rounded-full"
                        style={{ backgroundColor: accountColor(a, i) }}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1">
                          <span className="min-w-0 truncate text-sm font-bold">{a.name}</span>
                          {expense && <span className="shrink-0 rounded-md bg-[var(--clay-soft)] px-1 py-0.5 text-[10px] leading-3 text-[var(--clay)]">{income ? "支出" : "默认支出"}</span>}
                          {income && <span className="shrink-0 rounded-md bg-[var(--accent-soft)] px-1 py-0.5 text-[10px] leading-3 text-[var(--accent)]">{expense ? "收入" : "默认收入"}</span>}
                        </span>
                        {(a.type || date) && <span className="mt-0.5 block truncate text-xs tabular-nums text-[var(--dim)]">
                          {a.type}{a.type && date ? " · " : ""}
                          {date && <time dateTime={a.openingDate ?? undefined}>{date}</time>}
                        </span>}
                      </span>
                      <span className={`max-w-[44%] shrink-0 truncate text-right font-bold tabular-nums ${balance.length > 12 ? "text-[11px]" : "text-sm"}`}>
                        {balance}
                      </span>
                      <Menu aria-hidden size={16} className="shrink-0 cursor-grab text-[var(--dim)] opacity-60" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <EditNote text={note} />
        </section>
      </div>
      {sheet.sheet ? (
        <BottomSheet
          key={sheet.sheet.nonce}
          title={sheet.sheet.payload ? "编辑账户" : "新增账户"}
          closing={sheet.closing}
          busy={sheet.busy}
          onClose={() => sheet.close(sheet.sheet?.nonce)}
        >
          <AccountEditForm
            snapshot={snapshot}
            account={sheet.sheet.payload}
            onClose={() => sheet.close(sheet.sheet?.nonce)}
            onBusyChange={sheet.setBusy}
          />
        </BottomSheet>
      ) : null}
    </SubPage>
  );
}

// ---------------------------------------------------------------------------
// 账户页（2026-12-25 按草图骨架改版，12-26 压至一屏并加快捷键）：
// 四段——净资产卡（略大于资金账户卡，数字 = 总资产 − 总负债，下面只留总资产 /
// 总负债两列，总负债是分期欠款真实剩余）、快捷键卡（校准金额 /
// 新增账户 / 新增储蓄 / 新增计划）、资金账户（一行四个存钱地，
// 其余省略成 +N）、储蓄目标与计划管理两个方块卡并排（各留前两个
// 精简进度，其余 +N）。净资产、资金账户标题旁带小眼睛，默认状态
// 在我的「隐藏显示」里设。各块点进对应二级页：净资产进资产走势
// 折线图，资金账户进账户管理，储蓄目标 / 计划管理进各自二级页
// 看全部并增删改。草图顶部中间头像和汉堡菜单不要。一屏定高
// （.page-fit）+ 各段 shrink-0 只涨不缩：极矮视口整页滑动，
// 不压扁重叠。
// ---------------------------------------------------------------------------

type AccountCardId = "assetTrend" | "savingsGoals" | "plans";

// 存钱地小图标先按类型认（银行卡/微信/现金），没记类型的旧账户
// 再按名字认。颜色用账户自己的颜色。
function accountIcon(name: string, type?: string | null): LucideIcon {
  if (type === "微信" || name.includes("微信")) return MessageCircle;
  if (type === "现金" || name.includes("现金")) return Banknote;
  if (type === "银行卡" || type === "银行" || type === "定期") return Landmark;
  if (
    name.includes("银行") ||
    name.includes("工商") ||
    name.includes("宁波") ||
    name.includes("月月攒")
  ) {
    return Landmark;
  }
  return Wallet;
}

function AccountCardHeader({
  Icon,
  iconClassName,
  title,
  eye,
  hideLabel,
  showLabel,
  onOpen,
  openLabel,
  badge,
  showChevron,
}: {
  Icon: LucideIcon;
  iconClassName: string;
  title: string;
  eye?: EyeState;
  hideLabel?: string;
  showLabel?: string;
  onOpen?: () => void;
  openLabel?: string;
  badge?: string;
  // 整卡可点的方块卡（储蓄目标 / 计划管理）标题右边只放一个箭头
  // 提示能点进去，点击由整卡的覆盖按钮接，不再单独放按钮。
  showChevron?: boolean;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <span
        aria-hidden
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${iconClassName}`}
      >
        <Icon size={15} aria-hidden />
      </span>
      <h2 className="shrink-0 whitespace-nowrap font-[family-name:var(--font-ledger)] text-[16px] font-semibold leading-tight text-[var(--text)]">
        {title}
      </h2>
      {eye ? (
        <EyeToggleButton
          hidden={eye.hidden}
          onToggle={eye.toggle}
          hideLabel={hideLabel ?? `隐藏${title}金额`}
          showLabel={showLabel ?? `显示${title}金额`}
        />
      ) : null}
      <span className="flex-1" aria-hidden />
      {badge ? (
        <span className="shrink-0 rounded-full bg-[var(--surface-alt)] px-1.5 py-0.5 text-[11px] font-medium leading-tight text-[var(--dim)]">
          {badge}
        </span>
      ) : null}
      {onOpen ? (
        <button
          type="button"
          aria-label={openLabel ?? `查看${title}`}
          onClick={onOpen}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--dim)]"
        >
          <ChevronRight size={18} aria-hidden />
        </button>
      ) : showChevron ? (
        <ChevronRight size={18} aria-hidden className="shrink-0 text-[var(--dim)]" />
      ) : null}
    </div>
  );
}

// 储蓄目标 / 计划管理方块卡共用的紧凑行：小图标 + 名字 + 右边金额，
// 下面一行说明和一条进度条，只展示精简进度，点击由整卡接（进各自
// 二级菜单看详细）。半屏宽放得下：名字过长时截断，金额不换行。行
// 在卡里 flex-1 撑开，卡被一屏高度拉高时两行均匀分布，不挤在顶部。
function AccountGoalRow({
  Icon,
  color,
  title,
  sub,
  amount,
  progress,
  progressLabel,
}: {
  Icon: LucideIcon;
  color: string;
  title: string;
  sub: string;
  amount: ReactNode;
  progress: number | null;
  progressLabel: string;
}) {
  return (
    <div className="flex w-full flex-1 flex-col justify-center py-1.5">
      <span className="flex w-full items-center gap-1.5">
        <span aria-hidden className="shrink-0" style={{ color }}>
          <Icon size={14} aria-hidden />
        </span>
        <span className="min-w-0 flex-1 truncate text-[12px] font-semibold leading-snug text-[var(--text)]">
          {title}
        </span>
        <span
          className="shrink-0 whitespace-nowrap font-[family-name:var(--font-ledger)] text-[13px] font-semibold leading-tight"
          style={{ color }}
        >
          {amount}
        </span>
      </span>
      <span className="mt-0.5 block w-full truncate text-[10px] leading-relaxed text-[var(--dim)]">
        {sub}
      </span>
      {progress !== null ? (
        <span className="mt-1 block w-full">
          <ProgressBar
            value={progress}
            color={color}
            heightClass="h-1.5"
            label={progressLabel}
          />
        </span>
      ) : null}
    </div>
  );
}

// --- 储蓄目标 / 计划管理（通用增删改，2026-12-26） -------------------
// 储蓄目标就是 goals 表的每一行（应急金、旅游金只是其中两个），
// 关联了存钱地的已攒跟账户余额走。计划分两类：定期计划是
// deposits 的期数按 planName 归组（旧行没名字 = 定期复利计划），
// 分期计划是 installment_details 按 planName 归组。删除都是软删：
// 目标 archived=1，计划期数 status=已取消（读取时滤掉），表格
// 同步不会把它们带回来。

function goalList(snapshot: Snapshot): GoalItem[] {
  if (snapshot.goals) return snapshot.goals;
  // 旧缓存快照没有 goals 数组：用应急金/旅游金两块拼出来，
  // 刷新一次拿到新快照后就是全部目标了。
  const list: GoalItem[] = [];
  if (snapshot.emergency.goalId) {
    list.push({
      id: snapshot.emergency.goalId,
      name: "应急金",
      target: snapshot.emergency.target,
      current: emergencyInfo(snapshot).current,
      monthly: snapshot.emergency.monthlyDeposit,
      note: snapshot.emergency.note ?? null,
      accountId: snapshot.emergency.accountId ?? null,
    });
  }
  const travel = travelInfo(snapshot);
  if (snapshot.travel?.goalId) {
    list.push({
      id: snapshot.travel.goalId,
      name: "旅游金",
      target: snapshot.travel.target ?? 0,
      current: travel.current ?? 0,
      monthly: travel.monthlyDeposit,
      note: snapshot.travel.note ?? null,
      accountId: snapshot.travel.accountId ?? null,
    });
  }
  return list;
}

function goalColor(goal: GoalItem, index: number): string {
  if (goal.name.includes("应急")) return "#1d5c4d";
  if (goal.name.includes("旅游")) return "#d97706";
  return ACCOUNT_COLORS[index % ACCOUNT_COLORS.length] ?? "#1d5c4d";
}

function goalIcon(goal: GoalItem): LucideIcon {
  if (goal.name.includes("应急")) return Wallet;
  if (goal.name.includes("旅游")) return Gift;
  return PiggyBank;
}

type PlanGroup =
  | {
      kind: "deposit";
      key: string;
      name: string;
      tranches: DepositTranche[];
    }
  | {
      kind: "installment";
      key: string;
      name: string;
      items: InstallmentItem[];
    };

function planGroups(snapshot: Snapshot): PlanGroup[] {
  const groups: PlanGroup[] = [];
  const depositByName = new Map<string, DepositTranche[]>();
  for (const t of snapshot.deposits.tranches) {
    const name = t.planName || "定期复利计划";
    const list = depositByName.get(name) ?? [];
    list.push(t);
    depositByName.set(name, list);
  }
  for (const [name, tranches] of depositByName) {
    groups.push({ kind: "deposit", key: `deposit:${name}`, name, tranches });
  }
  const installmentByName = new Map<string, InstallmentItem[]>();
  for (const item of snapshot.installments.items) {
    const list = installmentByName.get(item.project) ?? [];
    list.push(item);
    installmentByName.set(item.project, list);
  }
  for (const [name, items] of installmentByName) {
    groups.push({ kind: "installment", key: `installment:${name}`, name, items });
  }
  return groups;
}

// 校准金额：选账户，填真实余额，先把差额摆出来问一句（多出/少了
// 是不是没记），确认后生成一条校准调整流水对平余额。校准不进
// 收入/支出统计，只变这个账户的余额（和总资产/净资产）。
function CalibrateForm({
  snapshot,
  onClose,
  onBusyChange,
}: {
  snapshot: Snapshot;
  onClose: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const accounts = activeAccounts(snapshot);
  const [accountId, setAccountId] = useState<string | null>(
    defaultAccount(snapshot, "支出")?.id ?? accounts[0]?.id ?? null,
  );
  const [realText, setRealText] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const edit = useFinanceEdit((message) => {
    setFormError(message);
    if (message.startsWith("已保存")) onClose();
  });
  const account = accounts.find((a) => a.id === accountId) ?? null;
  const bookBalance = account ? accountBalance(account) : null;
  const cleaned = realText.trim().replace(/[,，¥\s]/g, "");
  const realBalance =
    cleaned === "" ? null : Number.isFinite(Number(cleaned)) ? Math.round(Number(cleaned) * 100) / 100 : null;
  const diff =
    bookBalance !== null && realBalance !== null
      ? Math.round((realBalance - bookBalance) * 100) / 100
      : null;
  const save = () => {
    if (!account || bookBalance === null) {
      setFormError("先选一个账户");
      return;
    }
    if (realBalance === null || diff === null) {
      setFormError("真实余额要填一个数字，可以是负数");
      return;
    }
    if (diff === 0) {
      setFormError("账面和真实已经对平了，不用校准");
      return;
    }
    const today = todayShanghai();
    // 校准流水的日期不能早于账户起始日期，不然余额算不进去。
    const date =
      account.openingDate && account.openingDate > today
        ? account.openingDate
        : today;
    edit.mutate([
      {
        table: "records",
        id: `REC-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
        fields: {
          date,
          type: "校准",
          category: diff > 0 ? "校准调增" : "校准调减",
          amount: Math.abs(diff),
          note: `校准：账面 ${fmt(bookBalance)} → 真实 ${fmt(realBalance)}`,
          accountId: account.id,
          toAccountId: "",
          createdAt: new Date().toISOString(),
        },
      },
    ]);
  };
  useEffect(() => {
    onBusyChange?.(edit.isPending);
  }, [edit.isPending, onBusyChange]);
  if (accounts.length === 0) {
    return (
      <p className="text-sm leading-relaxed text-[var(--dim)]">
        还没有存钱地，先点「新增账户」加一个，再来校准。
      </p>
    );
  }
  return (
    <div>
      <AccountBubbleSelect
        label="校准哪个账户"
        accounts={accounts}
        valueId={accountId}
        onPick={(id) => {
          setAccountId(id);
          setFormError(null);
        }}
      />
      <p className="mt-3 text-sm text-[var(--text)]">
        账面余额{" "}
        <strong className="font-[family-name:var(--font-ledger)]">
          {bookBalance !== null ? fmt(bookBalance) : "—"}
        </strong>
        <span className="text-[var(--dim)]">，打开这个账户看一眼，真实还剩多少填下面。</span>
      </p>
      <div className="mt-3">
        <FormField
          label="真实余额（元）"
          value={realText}
          onChange={(v) => {
            setRealText(v);
            setFormError(null);
          }}
          inputMode="decimal"
          placeholder="比如 123.45"
        />
      </div>
      {diff !== null && account ? (
        diff === 0 ? (
          <p className="mt-3 rounded-xl bg-[var(--accent-soft)] px-3 py-2.5 text-sm leading-relaxed text-[var(--accent)]" role="status">
            正好对平，「{account.name}」账面和真实一样，不用校准。
          </p>
        ) : (
          <p className="mt-3 rounded-xl bg-[var(--amber-soft)] px-3 py-2.5 text-sm leading-relaxed text-[var(--text)]" role="status">
            比账面{diff > 0 ? "多" : "少"}了{" "}
            <strong>{fmt(Math.abs(diff))}</strong>，
            {diff > 0
              ? "是不是有收入或转入没记？"
              : "是不是有支出没记？"}
            确认校准后会生成一条校准调整（不进收入/支出统计），
            「{account.name}」余额对平到 {fmt(realBalance ?? 0)}。
          </p>
        )
      ) : null}
      <SaveCancel
        saving={edit.isPending}
        onSave={save}
        onCancel={onClose}
        saveLabel="确认校准"
      />
      <EditNote text={formError} />
    </div>
  );
}

// 新增/编辑一个储蓄目标：名字、目标金额、每月存、关联账户。
// 关联了账户，已攒就跟那个账户余额走；不关联就自己填已攒金额。
function SavingsGoalForm({
  snapshot,
  goal,
  onClose,
  onBusyChange,
}: {
  snapshot: Snapshot;
  goal: GoalItem | null;
  onClose: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const accounts = activeAccounts(snapshot);
  const [name, setName] = useState(goal?.name ?? "");
  const [targetText, setTargetText] = useState(goal ? String(goal.target) : "");
  const [monthlyText, setMonthlyText] = useState(
    goal?.monthly ? String(goal.monthly) : "",
  );
  const [accountId, setAccountId] = useState<string | null>(goal?.accountId ?? null);
  const [currentText, setCurrentText] = useState(goal ? String(goal.current) : "");
  const [noteText, setNoteText] = useState(goal?.note ?? "");
  const [formError, setFormError] = useState<string | null>(null);
  const edit = useFinanceEdit((message) => {
    setFormError(message);
    if (message.startsWith("已保存")) onClose();
  });
  const linkedAccount = accounts.find((a) => a.id === accountId) ?? null;
  const save = () => {
    if (!name.trim()) {
      setFormError("储蓄目标名字不能为空");
      return;
    }
    const target = targetText.trim() === "" ? 0 : parseAmount(targetText);
    const monthly = monthlyText.trim() === "" ? 0 : parseAmount(monthlyText);
    if (target === null || monthly === null) {
      setFormError("目标金额和每月存要填不小于 0 的数字");
      return;
    }
    let current: number;
    if (linkedAccount) {
      current = accountBalance(linkedAccount);
    } else {
      const parsed = currentText.trim() === "" ? 0 : parseAmount(currentText);
      if (parsed === null) {
        setFormError("已攒金额要填不小于 0 的数字");
        return;
      }
      current = parsed;
    }
    const id =
      goal?.id ??
      `GOAL-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    edit.mutate([
      {
        table: "goals",
        id,
        fields: {
          name: name.trim(),
          target,
          monthly,
          current,
          accountId: accountId ?? "",
          note: noteText.trim(),
          archived: 0,
        },
      },
    ]);
  };
  useEffect(() => {
    onBusyChange?.(edit.isPending);
  }, [edit.isPending, onBusyChange]);
  return (
    <div>
      <FormField label="目标名字" value={name} onChange={setName} placeholder="比如 应急金、旅游金" />
      <div className="mt-3 grid grid-cols-2 gap-3">
        <FormField label="目标金额（元）" value={targetText} onChange={setTargetText} inputMode="decimal" placeholder="比如 5000" />
        <FormField label="每月存（元）" value={monthlyText} onChange={setMonthlyText} inputMode="decimal" placeholder="可空" />
      </div>
      <div className="mt-3">
        <AccountBubbleSelect
          label="关联账户"
          accounts={accounts}
          valueId={accountId}
          onPick={setAccountId}
          allowNone
          onPickNone={() => setAccountId(null)}
        />
      </div>
      {linkedAccount ? (
        <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
          已攒跟着「{linkedAccount.name}」的余额走（现在 {fmt(accountBalance(linkedAccount))}），记账或转账到那个账户就会变。
        </p>
      ) : (
        <div className="mt-3">
          <FormField label="已攒金额（元）" value={currentText} onChange={setCurrentText} inputMode="decimal" placeholder="已经攒了多少" />
        </div>
      )}
      <div className="mt-3">
        <FormField label="备注" value={noteText} onChange={setNoteText} placeholder="可空" />
      </div>
      <SaveCancel
        saving={edit.isPending}
        onSave={save}
        onCancel={onClose}
        saveLabel={goal ? "保存修改" : "加这个目标"}
      />
      <EditNote text={formError} />
    </div>
  );
}

// 新增/编辑一个计划：定期计划（每期存一笔、存满若干月到期）或
// 分期计划（每期还一笔）。保存时整组期数一起写数据库；编辑时
// 已存入/已还的期数不动（金额、月份、状态都保留），只改还没到
// 的期数；期数改少时多出来的未到期数取消，改多时往后补。
function PlanForm({
  snapshot,
  plan,
  onClose,
  onBusyChange,
}: {
  snapshot: Snapshot;
  plan: PlanGroup | null;
  onClose: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [kind, setKind] = useState<"deposit" | "installment">(
    plan?.kind ?? "deposit",
  );
  const existingDeposit = plan?.kind === "deposit" ? plan.tranches : [];
  const existingInstallment = plan?.kind === "installment" ? plan.items : [];
  const link=useLink(snapshot,"分期",existingInstallment[0]?.planId||existingInstallment[0]?.project);
  const firstUnpaid = existingInstallment.find((i) => !i.paid);
  const [name, setName] = useState(plan?.name ?? "");
  const [amountText, setAmountText] = useState(
    plan?.kind === "deposit"
      ? String(existingDeposit.find((t) => t.status === "待存入")?.amount ?? existingDeposit[0]?.amount ?? "")
      : plan?.kind === "installment"
        ? String(firstUnpaid?.amount ?? existingInstallment[0]?.amount ?? "")
        : "",
  );
  const [periodsText, setPeriodsText] = useState(
    plan
      ? String(plan.kind === "deposit" ? existingDeposit.length : existingInstallment.length)
      : "12",
  );
  const [startMonth, setStartMonth] = useState(
    plan?.kind === "deposit"
      ? (existingDeposit[0]?.depositMonth ?? todayShanghai().slice(0, 7))
      : plan?.kind === "installment"
        ? (existingInstallment[0]?.month.slice(0, 7) ?? todayShanghai().slice(0, 7))
        : todayShanghai().slice(0, 7),
  );
  const [rateText, setRateText] = useState(
    plan?.kind === "deposit" ? String(existingDeposit[0]?.rateValue ?? "") : "",
  );
  const [termText, setTermText] = useState(
    plan?.kind === "deposit" ? String(existingDeposit[0]?.months ?? 12) : "12",
  );
  const [paidText, setPaidText] = useState("0");
  const [formError, setFormError] = useState<string | null>(null);
  const edit = useFinanceEdit((message) => {
    setFormError(message);
    if (message.startsWith("已保存")) onClose();
  });
  const doneCount =
    plan?.kind === "deposit"
      ? existingDeposit.filter((t) => t.status !== "待存入").length
      : existingInstallment.filter((i) => i.paid).length;
  const save = () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError("计划名字不能为空");
      return;
    }
    const amount = parseAmount(amountText);
    if (amount === null || amount <= 0) {
      setFormError("每期金额要填一个大于 0 的数字");
      return;
    }
    const periods = Number(periodsText.trim());
    if (!Number.isInteger(periods) || periods < 1 || periods > 60) {
      setFormError("期数要填 1 到 60 的整数");
      return;
    }
    if (!/^\d{4}-\d{2}$/.test(startMonth.trim())) {
      setFormError("开始月份要填成 2026-12 这样的格式");
      return;
    }
    if (plan && periods < doneCount) {
      setFormError(
        `已经${kind === "deposit" ? "存入" : "还了"} ${doneCount} 期，期数不能比这个少`,
      );
      return;
    }
    const clash = planGroups(snapshot).some(
      (g) => g.kind === kind && g.name === trimmedName && g.key !== plan?.key,
    );
    if (clash) {
      setFormError(`已经有一个叫「${trimmedName}」的${kind === "deposit" ? "定期" : "分期"}计划了，换个名字`);
      return;
    }
    const stamp = Date.now().toString(36).toUpperCase();
    const rows: EditRow[] = [];
    if (kind === "deposit") {
      const rate = rateText.trim() === "" ? 0 : Number(rateText.trim());
      if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
        setFormError("年利率填百分比数字，比如 1.3");
        return;
      }
      const term = Number(termText.trim());
      if (!Number.isInteger(term) || term < 1 || term > 120) {
        setFormError("每期存期要填 1 到 120 的整数月");
        return;
      }
      for (let i = 0; i < periods; i++) {
        const existing = existingDeposit[i];
        const done = existing !== undefined && existing.status !== "待存入";
        rows.push({
          table: "deposits",
          id: existing?.id ?? `DEP-${stamp}-${i + 1}`,
          fields: {
            planName: trimmedName,
            amount: done ? existing.amount : amount,
            rate: done ? (existing.rateValue ?? rate) : rate,
            months: done ? (existing.months ?? term) : term,
            startMonth: done ? existing.depositMonth : monthKeyAdd(startMonth.trim(), i),
            status: existing?.status ?? "待存入",
            note: existing?.note ?? "",
          },
        });
      }
      for (const extra of existingDeposit.slice(periods)) {
        if (extra.id) {
          rows.push({
            table: "deposits",
            id: extra.id,
            fields: { status: "已取消" },
          });
        }
      }
    } else {
      const paidCount = plan ? 0 : Number(paidText.trim() || "0");
      if (!Number.isInteger(paidCount) || paidCount < 0 || paidCount > periods) {
        setFormError("已还期数要填 0 到总期数之间的整数");
        return;
      }
      const planId =
        existingInstallment[0]?.planId ?? `PLAN-${stamp}`;
      for (let i = 0; i < periods; i++) {
        const existing = existingInstallment[i];
        rows.push({
          table: "installment_details",
          id: existing?.id ?? `INS-${stamp}-${i + 1}`,
          fields: {
            planId: existing?.planId ?? planId,
            planName: trimmedName,
            period: i + 1,
            month: existing?.paid
              ? existing.month.slice(0, 7)
              : monthKeyAdd(startMonth.trim(), i),
            amount: existing?.paid ? existing.amount : amount,
            status: existing ? (existing.paid ? "已还" : "未还") : i < paidCount ? "已还" : "未还",
          },
        });
      }
      for (const extra of existingInstallment.slice(periods)) {
        if (extra.id) {
          rows.push({
            table: "installment_details",
            id: extra.id,
            fields: { status: "已取消" },
          });
        }
      }
    }
    edit.mutate({rows,command:kind==="installment"?link.command(String(rows[0]?.fields.planId)) : undefined});
  };
  useEffect(() => {
    onBusyChange?.(edit.isPending);
  }, [edit.isPending, onBusyChange]);
  return (
    <div>
      {plan ? (
        <p className="text-sm text-[var(--dim)]">
          {kind === "deposit" ? "定期计划" : "分期计划"}
          {doneCount > 0
            ? ` · 已经${kind === "deposit" ? "存入" : "还了"} ${doneCount} 期，改动只影响还没到的期数`
            : ""}
        </p>
      ) : (
        <div
          className="grid grid-cols-2 gap-1 rounded-full border border-[var(--border)] bg-white/60 p-1"
          role="group"
          aria-label="计划类型"
        >
          {(
            [
              ["deposit", "定期计划", Landmark],
              ["installment", "分期计划", CreditCard],
            ] as const
          ).map(([key, label, Icon]) => {
            const active = kind === key;
            return (
              <button
                key={key}
                type="button"
                aria-label={`计划类型 ${label}`}
                aria-pressed={active}
                onClick={() => setKind(key)}
                className={
                  active
                    ? "flex items-center justify-center gap-1.5 rounded-full bg-[var(--accent)] py-2 text-sm font-semibold text-white transition-colors duration-300"
                    : "flex items-center justify-center gap-1.5 rounded-full py-2 text-sm text-[var(--dim)] transition-colors duration-300"
                }
              >
                <Icon size={16} aria-hidden />
                {label}
              </button>
            );
          })}
        </div>
      )}
      <div className="mt-3">
        <FormField
          label="计划名字"
          value={name}
          onChange={setName}
          placeholder={kind === "deposit" ? "比如 定期复利计划" : "比如 iPhone 18 Pro"}
        />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <FormField
          label={kind === "deposit" ? "每期存（元）" : "每期还（元）"}
          value={amountText}
          onChange={setAmountText}
          inputMode="decimal"
          placeholder="比如 1000"
        />
        <FormField label="期数" value={periodsText} onChange={setPeriodsText} inputMode="numeric" placeholder="比如 12" />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <FormField
          label={kind === "deposit" ? "第一期存入月份" : "第一期还款月份"}
          value={startMonth}
          onChange={setStartMonth}
          type="month"
        />
        {kind === "deposit" ? (
          <FormField label="年利率（%）" value={rateText} onChange={setRateText} inputMode="decimal" placeholder="比如 0.9，可空" />
        ) : !plan ? (
          <FormField label="已还期数" value={paidText} onChange={setPaidText} inputMode="numeric" placeholder="已经还了几期" />
        ) : (
          <div className="block">
            <span className="text-xs text-[var(--dim)]">已还期数</span>
            <p className="mt-1 px-1 py-2 text-sm text-[var(--text)]">
              {doneCount} 期（在计划卡里点期数改）
            </p>
          </div>
        )}
      </div>
      {kind === "deposit" ? (
        <div className="mt-3 grid grid-cols-2 gap-3">
          <FormField label="每期存期（月）" value={termText} onChange={setTermText} inputMode="numeric" placeholder="比如 12" />
          <p className="self-end pb-2 text-xs leading-relaxed text-[var(--dim)]">
            每期存满这个月数到期，本息按年利率算。
          </p>
        </div>
      ) : null}
      {kind==="installment"&&link.controls}
      <SaveCancel
        saving={edit.isPending}
        onSave={save}
        onCancel={onClose}
        saveLabel={plan ? "保存修改" : "加这个计划"}
      />
      <EditNote text={formError} />
    </div>
  );
}

// 储蓄目标详细卡：当前大数字 + 进度 + 四格（目标/已完成/每月存/
// 预计达成），右上角编辑/删除，删除先二次确认再软删落库。
function GoalCard({
  snapshot,
  goal,
  index,
  onEdit,
}: {
  snapshot: Snapshot;
  goal: GoalItem;
  index: number;
  onEdit: () => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  useBackDismiss(confirmDelete, () => setConfirmDelete(false));
  const [note, setNote] = useState<string | null>(null);
  const edit = useFinanceEdit(setNote);
  const color = goalColor(goal, index);
  const Icon = goalIcon(goal);
  const linkedName = accountNameById(snapshot, goal.accountId);
  const progress = pct(goal.current, goal.target);
  const gap = Math.max(0, goal.target - goal.current);
  const monthly = goal.monthly ?? 0;
  const monthsLeft =
    gap > 0 && monthly > 0 ? Math.ceil(gap / monthly) : null;
  // 旅游金照旧多一行：照每月存的速度，出发前（2027年5月）能攒到多少。
  const tripMonths = goal.name.includes("旅游")
    ? monthsBetween(todayShanghai().slice(0, 7), TRIP_MONTH)
    : null;
  const tripProjected =
    tripMonths !== null && tripMonths > 0 && monthly > 0
      ? goal.current + monthly * tripMonths
      : null;
  return (
    <section
      aria-label={`${goal.name}详细`}
      className="glass card-press rounded-[var(--radius)] p-5"
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
          style={{ backgroundColor: `${color}1f`, color }}
        >
          <Icon size={15} aria-hidden />
        </span>
        <h3 className="min-w-0 flex-1 truncate font-[family-name:var(--font-ledger)] text-[16px] font-semibold leading-tight text-[var(--text)]">
          {goal.name}
        </h3>
        <button
          type="button"
          aria-label={`编辑储蓄目标 ${goal.name}`}
          aria-haspopup="dialog"
          onClick={onEdit}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-[var(--dim)]"
        >
          <Pencil size={14} aria-hidden />
        </button>
        <button
          type="button"
          aria-label={`删除储蓄目标 ${goal.name}`}
          disabled={edit.isPending}
          onClick={() => setConfirmDelete(true)}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-[var(--clay)] disabled:opacity-50"
        >
          <Trash2 size={14} aria-hidden />
        </button>
      </div>
      <p className="mt-1.5 text-xs text-[var(--dim)]">
        {linkedName
          ? `存在「${linkedName}」里，余额变它就变`
          : "没关联账户，已攒金额自己填"}
        {goal.name.includes("旅游") ? " · 2027年5月去乌鲁木齐" : ""}
      </p>
      <div className="mt-1.5 flex items-end gap-3">
        <span
          className="font-[family-name:var(--font-ledger)] text-5xl font-semibold leading-none"
          style={{ color }}
        >
          <AnimatedMoney value={goal.current} />
        </span>
        <span className="pb-1 text-sm text-[var(--dim)]">已攒</span>
      </div>
      {goal.target > 0 ? (
        <>
          <div className="mt-4">
            <ProgressBar
              value={progress}
              color={color}
              heightClass="h-3.5"
              label={`${goal.name}完成进度`}
            />
          </div>
          <GoalStatGrid
            target={fmt(goal.target)}
            progress={`${Math.round(progress)}%`}
            monthly={monthly > 0 ? fmt(monthly) : "—"}
            eta={
              gap === 0
                ? "已达成"
                : monthsLeft !== null
                  ? etaMonthLabel(monthsLeft)
                  : "—"
            }
            color={color}
          />
          <p className="mt-3 text-sm text-[var(--text)]">
            {gap === 0 ? (
              `「${goal.name}」已经攒满啦。`
            ) : (
              <>
                还差 <strong>{fmt(gap)}</strong>
                {monthly > 0 && monthsLeft !== null
                  ? `，每月存 ${fmt(monthly)}，再存约 ${monthsLeft} 个月，预计 ${etaMonthLabel(monthsLeft)}前后攒满。`
                  : "，还没设每月存，点编辑填上就能算预计达成时间。"}
              </>
            )}
          </p>
        </>
      ) : (
        <p className="mt-3 text-sm text-[var(--dim)]">
          还没设目标金额，点右上角编辑填上，这里就能看进度。
        </p>
      )}
      {tripProjected !== null ? (
        <p className="mt-1.5 text-xs text-[var(--dim)]">
          照每月 {fmt(monthly)} 存到出发前，约能攒到 {fmt(tripProjected)}。
        </p>
      ) : null}
      {goal.note ? (
        <p className="mt-1.5 text-xs text-[var(--dim)]">{goal.note}</p>
      ) : null}
      {confirmDelete ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs text-[var(--clay)]">
            确定删掉「{goal.name}」？目标记录没了，账户里的钱不受影响。
          </span>
          <button
            type="button"
            aria-label={`确定删除储蓄目标 ${goal.name}`}
            disabled={edit.isPending}
            onClick={() =>
              edit.mutate([
                { table: "goals", id: goal.id, fields: { archived: 1 } },
              ])
            }
            className="flex items-center gap-1 rounded-full bg-[var(--clay)] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
          >
            <Trash2 size={13} aria-hidden />
            {edit.isPending ? "删除中…" : "确定删除"}
          </button>
          <button
            type="button"
            aria-label="取消删除储蓄目标"
            disabled={edit.isPending}
            onClick={() => setConfirmDelete(false)}
            className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--dim)] disabled:opacity-50"
          >
            先不删
          </button>
        </div>
      ) : null}
      <EditNote text={note} />
    </section>
  );
}

// 计划详细卡：定期计划逐期点存入状态，分期计划逐期点已还状态；
// 右上角编辑/删除，删除二次确认后整组期数取消落库。
function PlanCard({
  plan,
  onEdit,
}: {
  plan: PlanGroup;
  onEdit: () => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  useBackDismiss(confirmDelete, () => setConfirmDelete(false));
  const [note, setNote] = useState<string | null>(null);
  const edit = useFinanceEdit(setNote);
  const isDeposit = plan.kind === "deposit";
  const color = isDeposit ? "#d97706" : "#3e7cb1";
  const Icon = isDeposit ? Landmark : CreditCard;
  const remove = () => {
    if (plan.kind === "deposit") {
      edit.mutate(
        plan.tranches
          .filter((t) => t.id)
          .map((t) => ({
            table: "deposits" as const,
            id: t.id as string,
            fields: { status: "已取消" },
          })),
      );
    } else {
      edit.mutate(
        plan.items
          .filter((i) => i.id)
          .map((i) => ({
            table: "installment_details" as const,
            id: i.id as string,
            fields: { status: "已取消" },
          })),
      );
    }
  };
  return (
    <section
      aria-label={`${plan.name}${isDeposit ? "定期计划" : "分期计划"}详细`}
      className="glass card-press rounded-[var(--radius)] p-5"
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
          style={{ backgroundColor: `${color}1f`, color }}
        >
          <Icon size={15} aria-hidden />
        </span>
        <h3 className="min-w-0 flex-1 truncate font-[family-name:var(--font-ledger)] text-[16px] font-semibold leading-tight text-[var(--text)]">
          {plan.name}
        </h3>
        <span className="shrink-0 rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-[11px] font-medium text-[var(--dim)]">
          {isDeposit ? "定期" : "分期"}
        </span>
        <button
          type="button"
          aria-label={`编辑计划 ${plan.name}`}
          aria-haspopup="dialog"
          onClick={onEdit}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-[var(--dim)]"
        >
          <Pencil size={14} aria-hidden />
        </button>
        <button
          type="button"
          aria-label={`删除计划 ${plan.name}`}
          disabled={edit.isPending}
          onClick={() => setConfirmDelete(true)}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-[var(--clay)] disabled:opacity-50"
        >
          <Trash2 size={14} aria-hidden />
        </button>
      </div>
      {plan.kind === "deposit" ? (
        <DepositPlanBody plan={plan} edit={edit} />
      ) : (
        <InstallmentPlanBody plan={plan} edit={edit} />
      )}
      {confirmDelete ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-xs text-[var(--clay)]">
            确定删掉「{plan.name}」？
            {isDeposit
              ? "整组期数记录会取消，不再显示。"
              : "这笔分期欠款不再计入总负债。"}
          </span>
          <button
            type="button"
            aria-label={`确定删除计划 ${plan.name}`}
            disabled={edit.isPending}
            onClick={remove}
            className="flex items-center gap-1 rounded-full bg-[var(--clay)] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
          >
            <Trash2 size={13} aria-hidden />
            {edit.isPending ? "删除中…" : "确定删除"}
          </button>
          <button
            type="button"
            aria-label="取消删除计划"
            disabled={edit.isPending}
            onClick={() => setConfirmDelete(false)}
            className="rounded-full border border-[var(--border)] px-3 py-1.5 text-xs text-[var(--dim)] disabled:opacity-50"
          >
            先不删
          </button>
        </div>
      ) : null}
      <EditNote text={note} />
    </section>
  );
}

type FinanceEdit = ReturnType<typeof useFinanceEdit>;

function DepositPlanBody({
  plan,
  edit,
}: {
  plan: Extract<PlanGroup, { kind: "deposit" }>;
  edit: FinanceEdit;
}) {
  const tranches = plan.tranches;
  const deposited = tranches.filter((t) => t.status !== "待存入");
  const depositedSum = deposited.reduce((s, t) => s + t.amount, 0);
  const plannedSum = tranches.reduce((s, t) => s + t.amount, 0);
  const maturitySum = tranches.reduce((s, t) => s + (t.maturityValue ?? 0), 0);
  const rate = tranches[0]?.rate ?? "";
  const term = tranches[0]?.months ?? 12;
  const toggle = (t: DepositTranche) => {
    if (!t.id) return;
    edit.mutate([
      {
        table: "deposits",
        id: t.id,
        fields: { status: t.status === "待存入" ? "已存入" : "待存入" },
      },
    ]);
  };
  return (
    <div>
      <p className="mt-2 text-sm text-[var(--text)]">
        已存入 <strong>{deposited.length}/{tranches.length} 期</strong> ·{" "}
        {fmt(depositedSum)}
        <span className="text-[var(--dim)]">
          {" "}
          / 计划 {fmt(plannedSum)}
          {rate && rate !== "0.00%" ? ` · 年利率 ${rate}` : ""}
          {maturitySum > plannedSum
            ? `，全部到期本息约 ${fmt(maturitySum)}`
            : ""}
        </span>
      </p>
      <div className="mt-3">
        <ProgressBar
          value={pct(depositedSum, plannedSum)}
          color="var(--amber)"
          label={`${plan.name}存入进度`}
        />
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-4">
        {tranches.map((t) => {
          const done = t.status !== "待存入";
          return (
            <button
              key={t.id ?? t.period}
              type="button"
              disabled={edit.isPending || !t.id}
              aria-label={`${plan.name}第${t.period}期 ${t.depositMonth} 存 ${fmt(t.amount)}，现在${t.status}，点一下标记为${done ? "待存入" : "已存入"}`}
              onClick={() => toggle(t)}
              className={
                done
                  ? "rounded-lg bg-[var(--accent-soft)] px-2.5 py-2 text-left disabled:opacity-60"
                  : "rounded-lg border border-[var(--border)] px-2.5 py-2 text-left disabled:opacity-60"
              }
            >
              <div className="text-xs font-medium text-[var(--text)]">第{t.period}期</div>
              <div className="mt-0.5 text-[11px] leading-tight text-[var(--dim)]">
                存 {t.depositMonth}
                <br />
                到期 {t.maturityMonth}
              </div>
              <div className={`mt-1 text-[11px] font-medium ${done ? "text-[var(--accent)]" : "text-[var(--dim)]"}`}>
                {t.status}
              </div>
            </button>
          );
        })}
      </div>
      <p className="mt-3 text-xs text-[var(--dim)]">
        每期存满 {term} 个月到期。存了就点一下那期，标记已存入。
      </p>
    </div>
  );
}

function InstallmentPlanBody({
  plan,
  edit,
}: {
  plan: Extract<PlanGroup, { kind: "installment" }>;
  edit: FinanceEdit;
}) {
  const paidCount = plan.items.filter((i) => i.paid).length;
  const paidSum = plan.items.filter((i) => i.paid).reduce((s, i) => s + i.amount, 0);
  const totalSum = plan.items.reduce((s, i) => s + i.amount, 0);
  const toggle = (item: InstallmentItem) => {
    if (!item.id) return;
    edit.mutate([
      {
        table: "installment_details",
        id: item.id,
        fields: { status: item.paid ? "未还" : "已还" },
      },
    ]);
  };
  return (
    <div>
      <p className="mt-2 text-sm text-[var(--text)]">
        已还 <strong>{paidCount}/{plan.items.length} 期</strong> · {fmt(paidSum)}
        <span className="text-[var(--dim)]">
          {" "}
          / 总共 {fmt(totalSum)}，还剩 {fmt(Math.max(0, totalSum - paidSum))}
        </span>
      </p>
      <div className="mt-3">
        <ProgressBar
          value={pct(paidSum, totalSum)}
          color="var(--clay)"
          label={`${plan.name}还款进度`}
        />
      </div>
      <InstallmentGroup
        project={plan.name}
        items={plan.items}
        onToggle={toggle}
        toggling={edit.isPending}
        detail
        hideHeader
      />
    </div>
  );
}

type AccountShortcut = "calibrate" | "account" | "goal" | "plan";

function AccountSummarySection({
  snapshot,
  overviewEye,
  fundsEye,
  onOpen,
  onManageAccounts,
}: {
  snapshot: Snapshot;
  overviewEye: EyeState;
  fundsEye: EyeState;
  onOpen: (page: AccountCardId) => void;
  onManageAccounts: () => void;
}) {
  const ov = overviewInfo(snapshot);
  const accounts = activeAccounts(snapshot);
  // 资金账户只留一行四个，其余省略，标题旁 +N 提示，点进账户管理看全部。
  const shownAccounts = accounts.slice(0, 4);
  const extraAccounts = accounts.length - shownAccounts.length;
  // 储蓄目标 / 计划管理方块卡各留前两个，其余省略成标题旁 +N，
  // 点进二级页看全部（也能在那里新增、编辑、删除）。
  const goals = goalList(snapshot);
  const shownGoals = goals.slice(0, 2);
  const plans = planGroups(snapshot);
  const shownPlans = plans.slice(0, 2);
  const sheet = useBottomSheet<AccountShortcut>();
  const shortcuts = [
    {
      kind: "calibrate" as const,
      label: "校准金额",
      Icon: SlidersHorizontal,
      color: "#3e7cb1",
      ariaLabel: "校准金额，选账户填真实余额对平",
    },
    {
      kind: "account" as const,
      label: "新增账户",
      Icon: Wallet,
      color: "#1d5c4d",
      ariaLabel: "新增账户，填名字类型和起始余额",
    },
    {
      kind: "goal" as const,
      label: "新增储蓄",
      Icon: PiggyBank,
      color: "#d97706",
      ariaLabel: "新增储蓄目标，填名字目标金额和关联账户",
    },
    {
      kind: "plan" as const,
      label: "新增计划",
      Icon: CalendarPlus,
      color: "#c0563f",
      ariaLabel: "新增计划，定期或分期",
    },
  ];
  return (
    // 一屏放下（.page-fit 定高，和记账 / 统计同款）：四段 flex 按比例
    // 分高度、内容垂直居中。各段 shrink-0 只涨不缩——极矮视口下内容
    // 超出时整页滑动，卡片绝不被压扁叠在一起（2026-12-26 重叠的教训）。
    // 净资产卡略大、资金账户卡略小：两卡 flexGrow 此消彼长、总和
    // 不变，仍一屏放下不重叠。
    <div className="page-fit flex flex-col gap-2.5">
      {/* 净资产：数字就是净资产（总资产 − 总负债），下面只留总资产、
          总负债两列；整卡点进资产走势，小眼睛单独可点。 */}
      <section
        aria-label="净资产"
        style={{ flexGrow: 0.72 }}
        className="glass card-press relative flex shrink-0 flex-col justify-center rounded-[var(--radius)] px-4 py-2.5"
      >
        <button
          type="button"
          aria-label="净资产，查看资产走势"
          onClick={() => onOpen("assetTrend")}
          className="absolute inset-0 rounded-[var(--radius)]"
        />
        <div className="pointer-events-none relative">
          <div className="flex items-center gap-2">
            <span
              aria-hidden
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[rgba(62,124,177,0.12)] text-[#3e7cb1]"
            >
              <Scale size={14} aria-hidden />
            </span>
            <h2 className="font-[family-name:var(--font-ledger)] text-[15px] font-semibold leading-tight text-[var(--text)]">
              净资产
            </h2>
            <span className="pointer-events-auto">
              <EyeToggleButton
                hidden={overviewEye.hidden}
                onToggle={overviewEye.toggle}
                hideLabel="隐藏净资产金额"
                showLabel="显示净资产金额"
              />
            </span>
            <span className="flex-1" aria-hidden />
            <ChevronRight size={18} aria-hidden className="shrink-0 text-[var(--dim)]" />
          </div>
          <div
            className="font-[family-name:var(--font-ledger)] text-[26px] font-semibold leading-tight"
            style={{
              color: overviewEye.hidden
                ? "var(--dim)"
                : ov.netAssets !== null && ov.netAssets < 0
                  ? "var(--clay)"
                  : "#3e7cb1",
            }}
          >
            {overviewEye.hidden ? (
              "****"
            ) : ov.netAssets !== null ? (
              <AnimatedMoney value={ov.netAssets} />
            ) : (
              "—"
            )}
          </div>
          <div className="mt-1.5 grid grid-cols-2 divide-x divide-[var(--border)] border-t border-[var(--border)] pt-1.5">
            {(
              [
                {
                  label: "总资产",
                  Icon: Wallet,
                  color: "#1d5c4d",
                  value: ov.totalSavings,
                },
                {
                  label: "总负债",
                  Icon: CreditCard,
                  color: "#c0563f",
                  value: ov.installmentDebt,
                },
              ] as const
            ).map(({ label, Icon, color, value }) => (
              <div
                key={label}
                className="flex min-w-0 flex-col items-center gap-0.5 px-1 text-center"
              >
                <span className="flex items-center gap-1 text-[11px] leading-tight text-[var(--dim)]">
                  <Icon size={13} strokeWidth={1.9} aria-hidden style={{ color }} />
                  {label}
                </span>
                <span
                  className="whitespace-nowrap font-[family-name:var(--font-ledger)] text-[15px] font-semibold leading-tight"
                  style={{ color: overviewEye.hidden ? "var(--dim)" : color }}
                >
                  {overviewEye.hidden ? (
                    "****"
                  ) : value !== null ? (
                    <AnimatedMoney value={value} />
                  ) : (
                    "—"
                  )}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 快捷键：校准金额 / 新增账户 / 新增储蓄 / 新增计划，
          四个按键一排等宽，点了直接弹对应表单。 */}
      <section
        aria-label="快捷键"
        style={{ flexGrow: 0.45 }}
        className="glass flex shrink-0 flex-col justify-center rounded-[var(--radius)] px-2 py-1.5"
      >
        <div className="grid grid-cols-4">
          {shortcuts.map(({ kind, label, Icon, color, ariaLabel }) => (
            <button
              key={kind}
              type="button"
              aria-label={ariaLabel}
              aria-haspopup="dialog"
              aria-expanded={sheet.sheet?.payload === kind}
              onClick={() => sheet.open(kind)}
              className="flex flex-col items-center gap-1 py-1"
            >
              <span
                aria-hidden
                className="flex h-9 w-9 items-center justify-center rounded-full"
                style={{ backgroundColor: `${color}1f`, color }}
              >
                <Icon size={19} strokeWidth={1.9} aria-hidden />
              </span>
              <span className="text-xs leading-tight text-[var(--text)]">
                {label}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* 资金账户：一行四个存钱地（图标 + 名字 + 余额），多出来的
          省略成标题旁的 +N；点账户或箭头进账户管理看全部。 */}
      <section
        aria-label="资金账户"
        style={{ flexGrow: 0.58 }}
        className="glass card-press flex shrink-0 flex-col justify-center rounded-[var(--radius)] px-4 py-2"
      >
        <AccountCardHeader
          Icon={Wallet}
          iconClassName="bg-[var(--accent-soft)] text-[var(--accent)]"
          title="资金账户"
          eye={fundsEye}
          hideLabel="隐藏资金账户余额"
          showLabel="显示资金账户余额"
          onOpen={onManageAccounts}
          openLabel={
            extraAccounts > 0
              ? `资金账户，还有 ${extraAccounts} 个账户，打开账户管理查看全部`
              : "资金账户，打开账户管理"
          }
          badge={extraAccounts > 0 ? `+${extraAccounts}` : undefined}
        />
        {accounts.length === 0 ? (
          <button
            type="button"
            aria-label="还没有资金账户，打开账户管理添加"
            onClick={onManageAccounts}
            className="mt-1 py-1.5 text-left text-sm leading-relaxed text-[var(--dim)]"
          >
            还没有存钱地，点这里加一个（比如工商银行、微信零钱），填上现在的余额。
          </button>
        ) : (
          <div className="mt-1.5 grid grid-cols-4 gap-x-1">
            {shownAccounts.map((a, i) => {
              const Icon = accountIcon(a.name, a.type);
              const color = accountColor(a, i);
              return (
                <button
                  key={a.id}
                  type="button"
                  aria-label={`账户 ${a.name}，余额 ${
                    fundsEye.hidden ? "已隐藏" : fmt(accountBalance(a))
                  }，打开账户管理`}
                  onClick={onManageAccounts}
                  className="flex min-w-0 flex-col items-center gap-0.5 rounded-2xl px-0.5 py-1 text-center"
                >
                  <span
                    aria-hidden
                    className="flex h-9 w-9 items-center justify-center rounded-full"
                    style={{ backgroundColor: `${color}1f`, color }}
                  >
                    <Icon size={17} aria-hidden />
                  </span>
                  <span className="w-full truncate text-[11px] leading-tight text-[var(--text)]">
                    {a.name}
                  </span>
                  <span
                    className="whitespace-nowrap font-[family-name:var(--font-ledger)] text-[13px] font-semibold leading-tight"
                    style={{ color: fundsEye.hidden ? "var(--dim)" : "var(--text)" }}
                  >
                    {fundsEye.hidden ? "****" : fmt(accountBalance(a))}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* 储蓄目标 / 计划管理：两个方块卡并排，各留前两个精简进度，
          整卡点击进各自的二级页看全部详细并增删改。 */}
      <div style={{ flexGrow: 1.1 }} className="flex shrink-0 gap-2.5">
        <section
          aria-label="储蓄目标"
          className="glass card-press relative flex min-w-0 flex-1 flex-col rounded-[var(--radius)] px-3.5 py-2.5"
        >
          <button
            type="button"
            aria-label="储蓄目标，查看全部详细，可以新增编辑删除"
            onClick={() => onOpen("savingsGoals")}
            className="absolute inset-0 rounded-[var(--radius)]"
          />
          <div className="pointer-events-none relative flex flex-1 flex-col">
            <AccountCardHeader
              Icon={PiggyBank}
              iconClassName="bg-[var(--accent-soft)] text-[var(--accent)]"
              title="储蓄目标"
              showChevron
              badge={goals.length > 2 ? `+${goals.length - 2}` : undefined}
            />
            <div className="mt-1 flex flex-1 flex-col divide-y divide-[var(--border)]">
              {shownGoals.map((goal, i) => (
                <AccountGoalRow
                  key={goal.id}
                  Icon={goalIcon(goal)}
                  color={goalColor(goal, i)}
                  title={goal.name}
                  sub={
                    goal.target > 0
                      ? `目标 ${fmt(goal.target)} · ${Math.round(pct(goal.current, goal.target))}%`
                      : goal.monthly
                        ? `每月存 ${fmt(goal.monthly)}`
                        : "还没设目标 · 点开编辑"
                  }
                  amount={<AnimatedMoney value={Math.round(goal.current)} />}
                  progress={goal.target > 0 ? pct(goal.current, goal.target) : null}
                  progressLabel={`${goal.name}完成进度`}
                />
              ))}
              {shownGoals.length === 0 ? (
                <AccountGoalRow
                  Icon={PiggyBank}
                  color="#1d5c4d"
                  title="还没有目标"
                  sub="点开新增一个，比如应急金"
                  amount="—"
                  progress={null}
                  progressLabel="储蓄目标进度"
                />
              ) : null}
              {shownGoals.length === 1 ? (
                <AccountGoalRow
                  Icon={Plus}
                  color="#6f6a5e"
                  title="再加一个"
                  sub="点开可以新增储蓄目标"
                  amount="—"
                  progress={null}
                  progressLabel="新增储蓄目标"
                />
              ) : null}
            </div>
          </div>
        </section>

        <section
          aria-label="计划管理"
          className="glass card-press relative flex min-w-0 flex-1 flex-col rounded-[var(--radius)] px-3.5 py-2.5"
        >
          <button
            type="button"
            aria-label="计划管理，查看全部详细，可以新增编辑删除"
            onClick={() => onOpen("plans")}
            className="absolute inset-0 rounded-[var(--radius)]"
          />
          <div className="pointer-events-none relative flex flex-1 flex-col">
            <AccountCardHeader
              Icon={CalendarDays}
              iconClassName="bg-[var(--amber-soft)] text-[var(--amber)]"
              title="计划管理"
              showChevron
              badge={plans.length > 2 ? `+${plans.length - 2}` : undefined}
            />
            <div className="mt-1 flex flex-1 flex-col divide-y divide-[var(--border)]">
              {shownPlans.map((plan) => {
                if (plan.kind === "deposit") {
                  const deposited = plan.tranches.filter(
                    (t) => t.status !== "待存入",
                  );
                  const depositedSum = deposited.reduce((s, t) => s + t.amount, 0);
                  const plannedSum = plan.tranches.reduce((s, t) => s + t.amount, 0);
                  return (
                    <AccountGoalRow
                      key={plan.key}
                      Icon={Landmark}
                      color="#d97706"
                      title={plan.name}
                      sub={`已存 ${deposited.length}/${plan.tranches.length} 期 · ${fmt(plannedSum)}`}
                      amount={<AnimatedMoney value={Math.round(depositedSum)} />}
                      progress={pct(depositedSum, plannedSum)}
                      progressLabel={`${plan.name}存入进度`}
                    />
                  );
                }
                const paidCount = plan.items.filter((i) => i.paid).length;
                const paidSum = plan.items
                  .filter((i) => i.paid)
                  .reduce((s, i) => s + i.amount, 0);
                const totalSum = plan.items.reduce((s, i) => s + i.amount, 0);
                const remaining = Math.max(0, totalSum - paidSum);
                return (
                  <AccountGoalRow
                    key={plan.key}
                    Icon={CreditCard}
                    color="#c0563f"
                    title={plan.name}
                    sub={
                      remaining === 0
                        ? "已经还清啦"
                        : `已还 ${paidCount}/${plan.items.length} 期 · ${Math.round(pct(paidSum, totalSum))}%`
                    }
                    amount={<AnimatedMoney value={Math.round(remaining)} />}
                    progress={pct(paidSum, totalSum)}
                    progressLabel={`${plan.name}还款进度`}
                  />
                );
              })}
              {shownPlans.length === 0 ? (
                <AccountGoalRow
                  Icon={CalendarDays}
                  color="#d97706"
                  title="还没有计划"
                  sub="点开新增定期或分期计划"
                  amount="—"
                  progress={null}
                  progressLabel="计划进度"
                />
              ) : null}
              {shownPlans.length === 1 ? (
                <AccountGoalRow
                  Icon={Plus}
                  color="#6f6a5e"
                  title="再加一个"
                  sub="点开可以新增计划"
                  amount="—"
                  progress={null}
                  progressLabel="新增计划"
                />
              ) : null}
            </div>
          </div>
        </section>
      </div>

      {sheet.sheet ? (
        <BottomSheet
          key={sheet.sheet.nonce}
          title={
            sheet.sheet.payload === "calibrate"
              ? "校准金额"
              : sheet.sheet.payload === "account"
                ? "新增账户"
                : sheet.sheet.payload === "goal"
                  ? "新增储蓄目标"
                  : "新增计划"
          }
          closing={sheet.closing}
          busy={sheet.busy}
          onClose={() => sheet.close(sheet.sheet?.nonce)}
        >
          {sheet.sheet.payload === "calibrate" ? (
            <CalibrateForm
              snapshot={snapshot}
              onClose={() => sheet.close(sheet.sheet?.nonce)}
              onBusyChange={sheet.setBusy}
            />
          ) : sheet.sheet.payload === "account" ? (
            <AccountEditForm
              snapshot={snapshot}
              account={null}
              onClose={() => sheet.close(sheet.sheet?.nonce)}
              onBusyChange={sheet.setBusy}
            />
          ) : sheet.sheet.payload === "goal" ? (
            <SavingsGoalForm
              snapshot={snapshot}
              goal={null}
              onClose={() => sheet.close(sheet.sheet?.nonce)}
              onBusyChange={sheet.setBusy}
            />
          ) : (
            <PlanForm
              snapshot={snapshot}
              plan={null}
              onClose={() => sheet.close(sheet.sheet?.nonce)}
              onBusyChange={sheet.setBusy}
            />
          )}
        </BottomSheet>
      ) : null}
    </div>
  );
}

// 账户页各块的二级页，左上返回回账户、底部菜单账户保持选中：
// 净资产 -> 资产走势；储蓄目标 -> 全部目标详细卡（新增/编辑/删除
// 都在这里）；计划管理 -> 全部计划详细卡（定期逐期存入、分期逐期
// 已还，新增/编辑/删除也在这里）。
function AccountDetailPage({
  snapshot,
  page,
  closing,
  onBack,
  onManageAccounts,
}: {
  snapshot: Snapshot;
  page: AccountCardId;
  closing: boolean;
  onBack: () => void;
  onManageAccounts: () => void;
}) {
  const config = {
    assetTrend: {
      title: "资产走势",
      Icon: ChartColumn,
      iconClassName: "text-[#3e7cb1]",
    },
    savingsGoals: {
      title: "储蓄目标",
      Icon: PiggyBank,
      iconClassName: "text-[var(--accent)]",
    },
    plans: {
      title: "计划管理",
      Icon: CalendarDays,
      iconClassName: "text-[var(--amber)]",
    },
  }[page];
  const goalSheet = useBottomSheet<GoalItem | null>();
  const planSheet = useBottomSheet<PlanGroup | null>();
  const goals = goalList(snapshot);
  const plans = planGroups(snapshot);
  return (
    <SubPage
      title={config.title}
      Icon={config.Icon}
      iconClassName={config.iconClassName}
      closing={closing}
      onBack={onBack}
      backLabel="返回账户"
    >
      {page === "assetTrend" ? (
        <AssetsSection snapshot={snapshot} onManage={onManageAccounts} />
      ) : null}
      {page === "savingsGoals" ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 px-1">
            <p className="text-sm text-[var(--dim)]">
              {goals.length > 0
                ? `共 ${goals.length} 个目标，点卡片右上角可以编辑或删除`
                : "还没有储蓄目标"}
            </p>
            <EditButton
              label="新增储蓄目标"
              icon="plus"
              popupOpen={goalSheet.sheet !== null}
              onClick={() => goalSheet.open(null)}
            />
          </div>
          {goals.length === 0 ? (
            <section
              aria-label="还没有储蓄目标"
              className="glass rounded-[var(--radius)] p-5"
            >
              <p className="text-sm leading-relaxed text-[var(--dim)]">
                点右上角「新增」，加第一个目标（比如应急金存到 ¥8,000），关联上存钱地，已攒就跟着账户余额走。
              </p>
            </section>
          ) : (
            goals.map((goal, i) => (
              <GoalCard
                key={goal.id}
                snapshot={snapshot}
                goal={goal}
                index={i}
                onEdit={() => goalSheet.open(goal)}
              />
            ))
          )}
        </div>
      ) : null}
      {page === "plans" ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 px-1">
            <p className="text-sm text-[var(--dim)]">
              {plans.length > 0
                ? `共 ${plans.length} 个计划，点期数改状态，右上角编辑或删除`
                : "还没有计划"}
            </p>
            <EditButton
              label="新增计划"
              icon="plus"
              popupOpen={planSheet.sheet !== null}
              onClick={() => planSheet.open(null)}
            />
          </div>
          {plans.length === 0 ? (
            <section
              aria-label="还没有计划"
              className="glass rounded-[var(--radius)] p-5"
            >
              <p className="text-sm leading-relaxed text-[var(--dim)]">
                点右上角「新增」，加一个定期计划（每期存一笔）或分期计划（每期还一笔），期数会自动排好。
              </p>
            </section>
          ) : (
            plans.map((plan) => (
              <PlanCard
                key={plan.key}
                plan={plan}
                onEdit={() => planSheet.open(plan)}
              />
            ))
          )}
        </div>
      ) : null}
      {goalSheet.sheet ? (
        <BottomSheet
          key={goalSheet.sheet.nonce}
          title={goalSheet.sheet.payload ? "编辑储蓄目标" : "新增储蓄目标"}
          closing={goalSheet.closing}
          busy={goalSheet.busy}
          onClose={() => goalSheet.close(goalSheet.sheet?.nonce)}
        >
          <SavingsGoalForm
            snapshot={snapshot}
            goal={goalSheet.sheet.payload}
            onClose={() => goalSheet.close(goalSheet.sheet?.nonce)}
            onBusyChange={goalSheet.setBusy}
          />
        </BottomSheet>
      ) : null}
      {planSheet.sheet ? (
        <BottomSheet
          key={planSheet.sheet.nonce}
          title={planSheet.sheet.payload ? "编辑计划" : "新增计划"}
          closing={planSheet.closing}
          busy={planSheet.busy}
          onClose={() => planSheet.close(planSheet.sheet?.nonce)}
        >
          <PlanForm
            snapshot={snapshot}
            plan={planSheet.sheet.payload}
            onClose={() => planSheet.close(planSheet.sheet?.nonce)}
            onBusyChange={planSheet.setBusy}
          />
        </BottomSheet>
      ) : null}
    </SubPage>
  );
}

// ---------------------------------------------------------------------------
// 记账：流水读写数据库的 records 表（和 Ownly 安卓 app 共用同一张
// 表）。2026-12-22 起每笔选存钱地：支出从账户扣、收入进账户、
// 转账一支一收抵消只变账户；余额/总资产/净资产立刻跟着变。
// 转账不进支出/收入统计和本月收支。
// ---------------------------------------------------------------------------

// 校准是账户页「校准金额」生成的调整流水：只对平余额，不进
// 收入/支出统计，记一笔里不手动选这个类型。
type RecordType = "支出" | "收入" | "转账" | "校准";

const EXPENSE_CATEGORIES: { name: string; Icon: LucideIcon; color: string }[] = [
  { name: "餐饮", Icon: UtensilsCrossed, color: "#c0563f" },
  { name: "交通", Icon: Bus, color: "#3e7cb1" },
  { name: "购物", Icon: ShoppingBag, color: "#d97706" },
  { name: "娱乐", Icon: Gamepad2, color: "#8a6d3b" },
  { name: "日用", Icon: House, color: "#6b7f5e" },
  { name: "医疗", Icon: HeartPulse, color: "#b04a6e" },
  { name: "其他", Icon: CircleEllipsis, color: "#94705a" },
];

const INCOME_CATEGORIES: { name: string; Icon: LucideIcon; color: string }[] = [
  { name: "工资", Icon: Wallet, color: "#1d5c4d" },
  { name: "奖金", Icon: Gift, color: "#d97706" },
  { name: "其他", Icon: CircleEllipsis, color: "#94705a" },
];

function categoriesFor(type: RecordType) {
  return type === "收入" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
}

const TRANSFER_META = { name: "转账", Icon: ArrowRightLeft, color: "#3e7cb1" };
const CALIBRATE_META = { name: "校准", Icon: SlidersHorizontal, color: "#3e7cb1" };

function categoryMeta(category: string, type: string) {
  if (type === "转账") return TRANSFER_META;
  if (type === "校准") return { ...CALIBRATE_META, name: category || "校准" };
  const list = type === "收入" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  return (
    list.find((c) => c.name === category) ??
    EXPENSE_CATEGORIES.find((c) => c.name === category) ??
    INCOME_CATEGORIES.find((c) => c.name === category) ?? {
      name: category || "其他",
      Icon: CircleEllipsis,
      color: "#94705a",
    }
  );
}

// Today in Asia/Shanghai as YYYY-MM-DD (the user's timezone), so the
// default date and 本月汇总 don't flip a day early/late.
function todayShanghai(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

// 每笔账的时间戳存在 records.createdAt（ISO，和 Ownly 共用同一张表，
// 格式不变）；date 仍是 YYYY-MM-DD。显示和编辑都按 Asia/Shanghai 的
// 时:分，保存时把选的日期+时间拼回 ISO 写进 createdAt。
function shanghaiTime(d: Date): string {
  const text = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
  return text.replace(/^24:/, "00:");
}

function nowTimeShanghai(): string {
  return shanghaiTime(new Date());
}

// createdAt -> "12:30"（上海时间）。带时区的 ISO 先换算；没带时区的
// 直接取字面时分（Ownly 若存本地时间也不会被设备时区带偏）。
// 没有或解析不了返回 null，列表就不显示时间。
function timeFromCreatedAt(createdAt: string | null): string | null {
  if (!createdAt) return null;
  const naive = createdAt.match(/[T ](\d{2}):(\d{2})/);
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(createdAt.trim());
  if (naive && !hasZone) return `${naive[1]}:${naive[2]}`;
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return naive ? `${naive[1]}:${naive[2]}` : null;
  return shanghaiTime(d);
}

// 选的日期 + 时:分（上海时间，UTC+8 无夏令时）-> ISO 时间戳。
function createdAtFromDateTime(date: string, time: string): string {
  return new Date(`${date}T${time}:00+08:00`).toISOString();
}

function dayLabel(date: string, today: string): string {
  const toUtc = (d: string) => {
    const [y = 1970, m = 1, dd = 1] = d.split("-").map(Number);
    return Date.UTC(y, m - 1, dd);
  };
  const diffDays = Math.round((toUtc(today) - toUtc(date)) / 86400000);
  const [y = 1970, m = 1, dd = 1] = date.split("-").map(Number);
  const weekday = "日一二三四五六"[new Date(Date.UTC(y, m - 1, dd)).getUTCDay()] ?? "";
  const base = `${m}月${dd}日 周${weekday}`;
  if (diffDays === 0) return `今天 · ${base}`;
  if (diffDays === 1) return `昨天 · ${base}`;
  if (date.slice(0, 4) !== today.slice(0, 4)) return `${y}年${base}`;
  return base;
}

// 结余可以是负数：符号单独带，数字照常滚动。
function AnimatedSignedMoney({ value }: { value: number }) {
  const v = useCountUp(Math.abs(value));
  const shown = Number.isInteger(value) ? Math.round(v) : v;
  return <>{value < 0 ? `-${fmt(shown)}` : fmt(shown)}</>;
}

// 记一笔 / 编辑一条：类型切换（支出/收入/转账）、金额长条右边
// 的「账户」气泡框（转账时是转出/转入两个）、分类、日期+时间、备注。
// 时间默认当前时刻（编辑时是这笔原来的时间），可改，存进 createdAt。
// 编辑时还能删掉这条（点删除再确认一次）。表单住在底部弹窗
// （BottomSheet）里，保存/删除成功后 onClose 关掉弹窗。
function RecordEditForm({
  snapshot,
  initial,
  defaultDate,
  onClose,
  onBusyChange,
}: {
  snapshot: Snapshot;
  initial: RecordItem | null;
  // 新增时默认的日期：流水卡片当前选中的那天（没传就是今天）。
  defaultDate?: string;
  onClose: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const accounts = activeAccounts(snapshot);
  const [type, setType] = useState<RecordType>(
    initial?.type === "收入"
      ? "收入"
      : initial?.type === "转账"
        ? "转账"
        : initial?.type === "校准"
          ? "校准"
          : "支出",
  );
  // 账户默认按设置：支出用默认支出账户、收入用默认收入账户；
  // 编辑旧流水时用它原来选的（没选过就落到默认，保存后就连上了）。
  const [accountId, setAccountId] = useState<string | null>(
    initial?.accountId ??
      defaultAccount(snapshot, initial?.type === "收入" ? "收入" : "支出")?.id ??
      null,
  );
  const [accountTouched, setAccountTouched] = useState(false);
  const pickAccount = (id: string) => {
    setAccountTouched(true);
    setAccountId(id);
  };
  const [toAccountId, setToAccountId] = useState<string | null>(
    initial?.toAccountId ??
      accounts.find((a) => a.id !== (initial?.accountId ?? defaultAccount(snapshot, "支出")?.id))?.id ??
      null,
  );
  const [amountText, setAmountText] = useState(initial ? String(initial.amount) : "");
  const [category, setCategory] = useState(
    initial?.category ?? (EXPENSE_CATEGORIES[0]?.name ?? "其他"),
  );
  const [date, setDate] = useState(initial?.date ?? defaultDate ?? todayShanghai());
  const initialTime = initial ? timeFromCreatedAt(initial.createdAt) : null;
  const [time, setTime] = useState(initialTime ?? nowTimeShanghai());
  const [noteText, setNoteText] = useState(initial?.note ?? "");
  const [formError, setFormError] = useState<string | null>(null);
  const edit = useFinanceEdit((message) => {
    setFormError(message);
    if (message.startsWith("已保存")) onClose();
  });
  const switchType = (next: RecordType) => {
    setType(next);
    if (next !== "转账" && !categoriesFor(next).some((c) => c.name === category)) {
      setCategory(categoriesFor(next)[0]?.name ?? "其他");
    }
    // 切类型时账户跟到该类型的默认（转账的转出用默认支出账户）；
    // 已经手动选过账户就不覆盖他的选择。
    if (!initial && !accountTouched) {
      const fallback = defaultAccount(snapshot, next === "收入" ? "收入" : "支出");
      if (fallback) {
        setAccountId(fallback.id);
        if (next === "转账" && toAccountId === fallback.id) {
          setToAccountId(accounts.find((a) => a.id !== fallback.id)?.id ?? null);
        }
      }
    }
  };
  const save = () => {
    const amount = parseAmount(amountText);
    if (amount === null || amount <= 0) {
      setFormError("金额要填一个大于 0 的数字");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
      setFormError("日期要填成 2026-12-21 这样的格式");
      return;
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time.trim())) {
      setFormError("时间要填成 12:30 这样的格式");
      return;
    }
    if (type !== "转账" && !category.trim()) {
      setFormError("选一个分类再保存");
      return;
    }
    if (accounts.length > 0 && !accountId) {
      setFormError(type === "转账" ? "选一下转出账户" : "选一下账户再保存");
      return;
    }
    if (type === "转账" && (!toAccountId || toAccountId === accountId)) {
      setFormError("转入账户要选一个和转出不一样的");
      return;
    }
    const id =
      initial?.id ??
      `REC-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    edit.mutate([
      {
        table: "records",
        id,
        fields: {
          date: date.trim(),
          type,
          // 校准流水的分类是校准调增/调减，原样保留方向。
          category: type === "转账" ? "转账" : category.trim(),
          amount,
          note: noteText.trim(),
          accountId: accountId ?? "",
          toAccountId: type === "转账" ? (toAccountId ?? "") : "",
          // 日期+时间拼成 ISO 存进 createdAt（日期改了它跟着改）；
          // 都没改时保留原来的时间戳原样，不动秒数。
          createdAt:
            initial?.createdAt && initial.date === date.trim() && initialTime === time.trim()
              ? initial.createdAt
              : createdAtFromDateTime(date.trim(), time.trim()),
        },
      },
    ]);
  };
  const busy = edit.isPending;
  // Let the sheet know a save is in flight so tapping the
  // backdrop can't dismiss it mid-write.
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);
  return (
    <div>
      {type === "校准" ? (
        <p className="rounded-xl bg-[rgba(62,124,177,0.12)] px-3 py-2.5 text-sm leading-relaxed text-[var(--text)]">
          这是校准调整（{category}），只对平账户余额，不进收入/支出统计。改金额或账户，余额会跟着变。
        </p>
      ) : (
      <div
        className="grid grid-cols-3 gap-1 rounded-full border border-[var(--border)] bg-white/60 p-1"
        role="group"
        aria-label="记账类型"
      >
        {(["支出", "收入", "转账"] as RecordType[]).map((t) => {
          const active = type === t;
          const Icon = t === "支出" ? TrendingDown : t === "收入" ? TrendingUp : ArrowRightLeft;
          return (
            <button
              key={t}
              type="button"
              aria-label={`记为${t}`}
              aria-pressed={active}
              onClick={() => switchType(t)}
              className={
                active
                  ? `flex items-center justify-center gap-1.5 rounded-full py-2 text-sm font-semibold text-white transition-colors duration-300 ${
                      t === "支出"
                        ? "bg-[var(--clay)]"
                        : t === "收入"
                          ? "bg-[var(--accent)]"
                          : "bg-[#3e7cb1]"
                    }`
                  : "flex items-center justify-center gap-1.5 rounded-full py-2 text-sm text-[var(--dim)] transition-colors duration-300"
              }
            >
              <Icon size={16} aria-hidden />
              {t}
            </button>
          );
        })}
      </div>
      )}
      <div className="mt-3 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <FormField
            label="金额（元）"
            value={amountText}
            onChange={setAmountText}
            inputMode="decimal"
            placeholder="比如 12.3"
          />
        </div>
        {type !== "转账" ? (
          <div className="w-[8.5rem] shrink-0">
            <AccountBubbleSelect
              label="账户"
              accounts={accounts}
              valueId={accountId}
              onPick={pickAccount}
            />
          </div>
        ) : null}
      </div>
      {type === "转账" ? (
        <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-end gap-2">
          <AccountBubbleSelect
            label="转出账户"
            accounts={accounts}
            valueId={accountId}
            onPick={pickAccount}
          />
          <ArrowRightLeft size={16} aria-hidden className="mb-2.5 text-[var(--dim)]" />
          <AccountBubbleSelect
            label="转入账户"
            accounts={accounts}
            valueId={toAccountId}
            onPick={setToAccountId}
          />
        </div>
      ) : null}
      {type === "转账" ? (
        <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
          转账只变两个账户的余额，一支一收抵消，不进支出/收入统计。
        </p>
      ) : null}
      <div className="mt-3 grid grid-cols-2 gap-3">
        <FormField label="日期" value={date} onChange={setDate} type="date" />
        <FormField label="时间" value={time} onChange={setTime} type="time" />
      </div>
      {type !== "转账" && type !== "校准" ? (
      <div className="mt-3">
        <span className="text-xs text-[var(--dim)]">分类</span>
        <div className="mt-1.5 grid grid-cols-4 gap-2" role="group" aria-label="选择分类">
          {categoriesFor(type).map(({ name, Icon, color }) => {
            const active = category === name;
            return (
              <button
                key={name}
                type="button"
                aria-label={`分类 ${name}`}
                aria-pressed={active}
                onClick={() => setCategory(name)}
                className={
                  active
                    ? "flex flex-col items-center gap-1 rounded-xl border-2 bg-white/80 py-2.5 text-xs font-semibold text-[var(--text)]"
                    : "flex flex-col items-center gap-1 rounded-xl border border-[var(--border)] bg-white/40 py-2.5 text-xs text-[var(--dim)]"
                }
                style={active ? { borderColor: color } : undefined}
              >
                <Icon size={20} aria-hidden style={{ color }} />
                {name}
              </button>
            );
          })}
        </div>
      </div>
      ) : null}
      <div className="mt-3">
        <FormField label="备注" value={noteText} onChange={setNoteText} placeholder="可空，比如 午饭" />
      </div>
      <SaveCancel
        saving={busy}
        onSave={save}
        onCancel={onClose}
        saveLabel={initial ? "保存修改" : "记上这一笔"}
      />
      <EditNote text={formError} />
    </div>
  );
}

// 日期按钮上的短标签：「12月21日」，跨年时带年份。
function shortDateLabel(date: string, today: string): string {
  const [y = 1970, m = 1, dd = 1] = date.split("-").map(Number);
  return date.slice(0, 4) === today.slice(0, 4)
    ? `${m}月${dd}日`
    : `${y}年${m}月${dd}日`;
}

// 日历气泡（2026-12-22 从底部弹窗改成气泡框，和收入统计选时间
// 同款）：月历视图，可切上/下月；有账单的日期带小圆点，选中日
// 高亮，今天描边；点某天即选中并收起，「回到今天」一步跳回。
// 尺寸比弹窗时压紧一圈，气泡落在流水卡上不压底部菜单。
function CalendarPicker({
  selected,
  today,
  datesWithRecords,
  onPick,
}: {
  selected: string;
  today: string;
  datesWithRecords: Set<string>;
  onPick: (date: string) => void;
}) {
  const [viewMonth, setViewMonth] = useState(selected.slice(0, 7));
  const [vy = 1970, vm = 1] = viewMonth.split("-").map(Number);
  const firstWeekday = new Date(Date.UTC(vy, vm - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(vy, vm, 0)).getUTCDate();
  const shiftMonth = (delta: number) => {
    const total = vy * 12 + (vm - 1) + delta;
    const ny = Math.floor(total / 12);
    const nm = (total % 12) + 1;
    setViewMonth(`${ny}-${String(nm).padStart(2, "0")}`);
  };
  const cells: (string | null)[] = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) =>
      `${viewMonth}-${String(i + 1).padStart(2, "0")}`,
    ),
  ];
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          aria-label="上个月"
          onClick={() => shiftMonth(-1)}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[var(--dim)]"
        >
          <ChevronLeft size={16} aria-hidden />
        </button>
        <h3 className="font-[family-name:var(--font-ledger)] text-base font-semibold text-[var(--text)]">
          {vy}年{vm}月
        </h3>
        <button
          type="button"
          aria-label="下个月"
          onClick={() => shiftMonth(1)}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[var(--dim)]"
        >
          <ChevronRight size={16} aria-hidden />
        </button>
      </div>
      <div
        className="mt-2 grid grid-cols-7 text-center text-[11px] text-[var(--dim)]"
        aria-hidden
      >
        {"日一二三四五六".split("").map((w) => (
          <span key={w} className="py-0.5">
            周{w}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7" role="group" aria-label={`${vy}年${vm}月日期`}>
        {cells.map((date, i) => {
          if (!date) return <span key={`blank-${i}`} aria-hidden />;
          const day = Number(date.slice(8, 10));
          const isSelected = date === selected;
          const isToday = date === today;
          const hasRecords = datesWithRecords.has(date);
          return (
            <button
              key={date}
              type="button"
              aria-label={`选择${vy}年${vm}月${day}日${isToday ? "（今天）" : ""}${hasRecords ? "，有账单" : ""}`}
              aria-pressed={isSelected}
              aria-current={isToday ? "date" : undefined}
              onClick={() => onPick(date)}
              className="relative flex h-10 items-center justify-center"
            >
              <span
                className={
                  isSelected
                    ? "flex h-8 w-8 items-center justify-center rounded-full bg-[var(--accent)] text-sm font-semibold text-white"
                    : isToday
                      ? "flex h-8 w-8 items-center justify-center rounded-full text-sm font-semibold text-[var(--accent)] ring-1 ring-[var(--accent)]"
                      : "flex h-8 w-8 items-center justify-center rounded-full text-sm text-[var(--text)]"
                }
              >
                {day}
              </span>
              {hasRecords ? (
                <span
                  aria-hidden
                  className={`absolute bottom-0.5 h-1 w-1 rounded-full ${
                    isSelected ? "bg-white" : "bg-[var(--clay)]"
                  }`}
                />
              ) : null}
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-[11px] text-[var(--dim)]">
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[var(--clay)]" />
          有账单
        </span>
        <button
          type="button"
          aria-label="回到今天"
          onClick={() => onPick(today)}
          className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-white/60 px-3.5 py-1.5 text-xs font-medium text-[var(--accent)]"
        >
          <CalendarDays size={14} aria-hidden />
          回到今天
        </button>
      </div>
    </div>
  );
}

// 选月弹窗：年份可切上/下一年，12 个月网格；有账单的月份带小圆点，
// 当前选中月高亮，本月描边；点某月即选中并关闭，「回到本月」一步跳回。
function MonthPicker({
  expense = false,
  selectedMonth,
  currentMonth,
  monthsWithRecords,
  onPick,
}: {
  selectedMonth: string;
  currentMonth: string;
  expense?: boolean;
  monthsWithRecords: Set<string>;
  onPick: (month: string) => void;
}) {
  const [viewYear, setViewYear] = useState(Number(selectedMonth.slice(0, 4)));
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          aria-label="上一年"
          onClick={() => setViewYear((y) => y - 1)}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[var(--dim)]"
        >
          <ChevronLeft size={18} aria-hidden />
        </button>
        <h3 className="font-[family-name:var(--font-ledger)] text-base font-semibold text-[var(--text)]">
          {viewYear}年
        </h3>
        <button
          type="button"
          aria-label="下一年"
          disabled={expense && viewYear >= Number(currentMonth.slice(0, 4))}
          onClick={() => setViewYear((y) => y + 1)}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[var(--dim)]"
        >
          <ChevronRight size={18} aria-hidden />
        </button>
      </div>
      <div
        className="mt-3 grid grid-cols-4 gap-2"
        role="group"
        aria-label={`${viewYear}年月份`}
      >
        {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
          const monthKey = `${viewYear}-${String(m).padStart(2, "0")}`;
          const isSelected = monthKey === selectedMonth;
          const isCurrent = monthKey === currentMonth;
          const hasRecords = monthsWithRecords.has(monthKey);
          return (
            <button
              key={monthKey}
              type="button"
              disabled={expense && monthKey > currentMonth}
              aria-label={`选择${viewYear}年${m}月${expense ? "支出统计" : "记账"}${isCurrent ? "（本月）" : ""}${hasRecords ? "，有账单" : ""}`}
              aria-pressed={isSelected}
              onClick={() => onPick(monthKey)}
              className={`relative flex ${expense ? "h-11" : "h-14"} items-center justify-center rounded-2xl text-[15px] disabled:opacity-30 ${
                isSelected
                  ? "bg-[var(--accent)] font-semibold text-white"
                  : isCurrent
                    ? "font-semibold text-[var(--accent)] ring-1 ring-[var(--accent)]"
                    : "bg-white/50 text-[var(--text)]"
              }`}
            >
              {m}月
              {hasRecords ? (
                <span
                  aria-hidden
                  className={`absolute bottom-2 h-1.5 w-1.5 rounded-full ${
                    isSelected ? "bg-white" : "bg-[var(--clay)]"
                  }`}
                />
              ) : null}
            </button>
          );
        })}
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-[11px] text-[var(--dim)]">
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[var(--clay)]" />
          有账单
        </span>
        <button
          type="button"
          aria-label="回到本月"
          onClick={() => onPick(currentMonth)}
          className="flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-white/60 px-3.5 py-1.5 text-xs font-medium text-[var(--accent)]"
        >
          <CalendarDays size={14} aria-hidden />
          回到本月
        </button>
      </div>
    </div>
  );
}

function RecordsSection({
  snapshot,
  autoOpenRecord = false,
  onAutoOpenRecord,
}: {
  snapshot: Snapshot;
  // 总览快捷按键「记账」跳过来时为 true：页面一打开就弹出记一笔弹窗，
  // 弹完立刻回调清掉，之后从底部菜单进记账页不会再自动弹。
  autoOpenRecord?: boolean;
  onAutoOpenRecord?: () => void;
}) {
  const records = snapshot.records ?? [];
  const today = todayShanghai();
  const currentMonth = today.slice(0, 7);
  // 汇总卡看哪一月：默认本月，点标题旁的箭头弹选月弹窗换月份。
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const month = selectedMonth;
  const isCurrentMonth = month === currentMonth;
  const monthNumber = Number(month.slice(5, 7));
  // 跨年时标题带年份，免得和今年同月混淆。
  const monthTitle =
    month.slice(0, 4) === today.slice(0, 4)
      ? `${monthNumber}月记账`
      : `${month.slice(0, 4)}年${monthNumber}月记账`;
  const monthLabelPrefix = isCurrentMonth ? "本月" : `${monthNumber}月`;
  const monthRecords = records.filter((r) => r.date.startsWith(month));
  const monthExpense = monthRecords
    .filter((r) => r.type === "支出")
    .reduce((s, r) => s + r.amount, 0);
  const monthIncome = monthRecords
    .filter((r) => r.type === "收入")
    .reduce((s, r) => s + r.amount, 0);
  const monthBalance = Math.round((monthIncome - monthExpense) * 100) / 100;
  const sheet = useBottomSheet<RecordItem | null>();
  // 日期气泡：点流水卡右上角日期按键，在按键正下方弹日历气泡
  // （2026-12-22 从底部弹窗改过来，样式和收入统计选时间同款），
  // 选完或点外面收起。maxH 打开时按按键位置算，气泡底边不压
  // 底部菜单，矮屏上气泡内部滚动。
  const calendar = useBubble();
  const [calendarMaxH, setCalendarMaxH] = useState<number | null>(null);
  const calendarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!calendar.expanded) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        calendarRef.current &&
        !calendarRef.current.contains(e.target as Node)
      ) {
        calendar.close();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") calendar.close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
    // calendar.close 读当前展开状态，展开/收起时重新绑定即可。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calendar.expanded]);
  const monthPicker = useBottomSheet<true>();
  const autoOpenedRef = useRef(false);
  useEffect(() => {
    if (!autoOpenRecord || autoOpenedRef.current) return;
    autoOpenedRef.current = true;
    sheet.open(null);
    onAutoOpenRecord?.();
    // 只在快捷按键跳进来那一次弹；sheet.open 每次渲染都是新函数，
    // 不能进依赖数组，否则每次渲染都会重弹。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoOpenRecord]);
  // 流水只看一天：默认今天，右上角日期按钮弹日历气泡换日子。
  const [selectedDate, setSelectedDate] = useState(today);
  const dayRecords = records.filter((r) => r.date === selectedDate);
  const {api}=useBook();
  const queryClient=useQueryClient();
  const hidden=useHidden();
  const visible=dayRecords.filter(r=>!hidden.ids.has(r.id));
  const [swiped,swipe]=useState<string|null>(null);
  const [deleting,ask]=useState<RecordItem|null>(null);
  const deletion=useMutation({
    mutationFn:(r:RecordItem)=>api.deleteRecord({id:r.id}),
    onSuccess:async()=>{ask(null);await queryClient.invalidateQueries({queryKey:["finance-snapshot"]})}
  });
  useBackDismiss(!!swiped,()=>swipe(null));
  useBackDismiss(!!deleting,()=>{if(!deletion.isPending)ask(null)});
  useEffect(()=>swipe(null),[selectedDate]);
  const dayExpense = dayRecords
    .filter((r) => r.type === "支出")
    .reduce((s, r) => s + r.amount, 0);
  const dayIncome = dayRecords
    .filter((r) => r.type === "收入")
    .reduce((s, r) => s + r.amount, 0);
  const datesWithRecords = new Set(records.map((r) => r.date));
  const monthsWithRecords = new Set(records.map((r) => r.date.slice(0, 7)));
  // 换汇总月份时流水跟着跳：回到本月跳今天，其他月保持同日
  // （31 号跳到没有 31 号的月份时落在该月最后一天）。
  const pickMonth = (monthKey: string) => {
    setSelectedMonth(monthKey);
    if (monthKey === currentMonth) {
      setSelectedDate(today);
    } else {
      const [y = 1970, m = 1] = monthKey.split("-").map(Number);
      const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
      const day = Math.min(Number(selectedDate.slice(8, 10)), daysInMonth);
      setSelectedDate(`${monthKey}-${String(day).padStart(2, "0")}`);
    }
    monthPicker.close(monthPicker.sheet?.nonce);
  };
  // 换日子后列表滚回顶部，从那天最新的一笔看起。
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [selectedDate]);
  return (
    <div className="page-fit flex flex-col gap-4">
      {/* 汇总卡吃掉一屏的剩余高度（内容垂直居中），但只涨不缩：
          flex-shrink 为 0 且 min-height 按内容保底，iPhone 上壳层
          占掉顶部后高度再紧，也不会把金额行压扁裁掉；不够的高度
          由下面流水列表区让出来（行高跟着五等分，仍正好 5 笔）。 */}
      <section
        aria-label={`${monthTitle}汇总`}
        className="glass card-press flex min-h-fit flex-col justify-center rounded-[var(--radius)] px-6 pb-6 pt-5 [flex:1_0_auto]"
      >
        <div className="mb-3.5 flex shrink-0 items-center justify-between gap-3">
          <h2 className="font-[family-name:var(--font-ledger)] text-lg font-semibold text-[var(--text)]">
            <button
              type="button"
              aria-label={`切换记账月份，当前${monthTitle}`}
              aria-haspopup="dialog"
              aria-expanded={monthPicker.sheet !== null}
              onClick={() => monthPicker.open(true)}
              className="flex items-center gap-1"
            >
              {monthTitle}
              <ChevronDown size={16} aria-hidden className="text-[var(--dim)]" />
            </button>
          </h2>
          <button
            type="button"
            aria-label="记一笔"
            aria-haspopup="dialog"
            aria-expanded={sheet.sheet !== null && sheet.sheet.payload === null}
            onClick={() => sheet.open(null)}
            className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-medium text-white"
          >
            <Plus size={16} aria-hidden />
            记一笔
          </button>
        </div>
        <div className="grid shrink-0 grid-cols-3 gap-4 text-center">
          <div>
            <div className="flex items-center justify-center gap-1 text-xs text-[var(--dim)]">
              <TrendingDown size={13} aria-hidden className="text-[var(--clay)]" />
              {monthLabelPrefix}支出
            </div>
            <div className="mt-1.5 font-[family-name:var(--font-ledger)] text-lg font-semibold leading-[1.4] text-[var(--clay)]">
              <AnimatedMoney value={Math.round(monthExpense * 100) / 100} />
            </div>
          </div>
          <div>
            <div className="flex items-center justify-center gap-1 text-xs text-[var(--dim)]">
              <TrendingUp size={13} aria-hidden className="text-[var(--accent)]" />
              {monthLabelPrefix}收入
            </div>
            <div className="mt-1.5 font-[family-name:var(--font-ledger)] text-lg font-semibold leading-[1.4] text-[var(--accent)]">
              <AnimatedMoney value={Math.round(monthIncome * 100) / 100} />
            </div>
          </div>
          <div>
            <div className="flex items-center justify-center gap-1 text-xs text-[var(--dim)]">
              <Wallet size={13} aria-hidden />
              {monthLabelPrefix}结余
            </div>
            <div
              className={`mt-1.5 font-[family-name:var(--font-ledger)] text-lg font-semibold leading-[1.4] ${
                monthBalance < 0 ? "text-[var(--clay)]" : "text-[var(--text)]"
              }`}
            >
              <AnimatedSignedMoney value={monthBalance} />
            </div>
          </div>
        </div>
      </section>
      {/* 流水固定一张卡片：只显示选中那一天，列表区自适应剩余高度
          且正好显示 5 笔（见下面滚动区），第 6 笔起在卡片里上下滑，
          页面本身不滑。卡片可以被压矮（min-h-0），让汇总卡先保底。 */}
      <section
        aria-label="记账流水"
        className="glass flex min-h-0 flex-col rounded-[var(--radius)] px-6 py-5 [flex:0_1_auto]"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-[family-name:var(--font-ledger)] text-lg font-semibold text-[var(--text)]">
            流水
          </h2>
          {/* 日期按键位置不变，点击后在它正下方弹日历气泡（右对齐
              按键、向左展开，宽度封顶不超出屏幕）。 */}
          <div ref={calendarRef} className="relative shrink-0">
            <button
              type="button"
              aria-label={`选择日期，当前${dayLabel(selectedDate, today)}`}
              aria-haspopup="true"
              aria-expanded={calendar.expanded}
              onClick={(e) => {
                if (!calendar.expanded) {
                  // 气泡可用高度 = 按键底边到视口底，扣掉气泡间距、
                  // 底部菜单（约 73px + 安全区）和一点余量。
                  const rect = e.currentTarget.getBoundingClientRect();
                  setCalendarMaxH(
                    Math.max(240, window.innerHeight - rect.bottom - 124),
                  );
                }
                calendar.toggle();
              }}
              className="flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border)] bg-white/60 px-4 py-2 text-sm font-medium text-[var(--text)]"
            >
              <CalendarDays size={16} aria-hidden className="text-[var(--accent)]" />
              {shortDateLabel(selectedDate, today)}
              <ChevronDown
                size={14}
                aria-hidden
                className={`text-[var(--dim)] transition-transform duration-300 ${calendar.expanded ? "rotate-180" : ""}`}
              />
            </button>
            {calendar.mounted ? (
              <div
                aria-label="选择日期"
                style={{ transformOrigin: "calc(100% - 23px) 0" }}
                className={`${calendar.closing ? "popover-closing" : "popover-in"} absolute right-0 top-[calc(100%+8px)] z-40 w-[min(19.5rem,calc(100vw-3.5rem))]`}
              >
                {/* 小三角指向日期按键右侧的小箭头（在滚动层外面，
                    不会被 overflow 裁掉） */}
                <span
                  aria-hidden
                  className="absolute -top-[7px] right-[16px] z-10 h-3.5 w-3.5 rotate-45 border-l border-t border-white/70 bg-white/90"
                />
                <div
                  style={{ maxHeight: calendarMaxH ?? undefined }}
                  className="record-scroll overflow-y-auto overscroll-contain rounded-2xl border border-white/70 bg-white/90 p-3 shadow-[0_16px_40px_rgba(43,38,32,0.18)] backdrop-blur-xl"
                >
                  <CalendarPicker
                    selected={selectedDate}
                    today={today}
                    datesWithRecords={datesWithRecords}
                    onPick={(date) => {
                      setSelectedDate(date);
                      // 日历里换到别的月份，汇总卡也跟到那一月，两边始终一致。
                      setSelectedMonth(date.slice(0, 7));
                      calendar.close();
                    }}
                  />
                </div>
              </div>
            ) : null}
          </div>
        </div>
        <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-[13px] text-[var(--dim)]">
          <span>
            {dayLabel(selectedDate, today)}
            {dayRecords.length > 0 ? ` · 共 ${dayRecords.length} 笔` : ""}
          </span>
          <span className="tabular-nums">
            支出{" "}
            <span className="font-medium text-[var(--clay)]">
              {fmt(Math.round(dayExpense * 100) / 100)}
            </span>
            {" · "}收入{" "}
            <span className="font-medium text-[var(--accent)]">
              {fmt(Math.round(dayIncome * 100) / 100)}
            </span>
          </span>
        </div>
        {/* 列表区高度自适应：理想高度 22.75rem（5 行 × 4.5rem 加
            4 条分隔线），一屏放不下时它先让高度，行高按列表区高度
            五等分（.record-row 用 cqh），仍正好完整显示 5 笔，第 6
            笔起在区内上下滑。滚动区向右探出卡片内边距（-mr-6），
            滚动条贴近卡片右边缘；pr-6 把列表内容推回原位，金额等
            数据不被滚动条压住。 */}
        <div
          ref={listRef}
          className="record-scroll record-list -mr-6 mt-3 h-[22.75rem] min-h-0 overflow-y-auto overscroll-contain pr-6"
        >
          {hidden.error&&<p role="alert">{hidden.error}</p>}
          {deleting&&<Center title="删除这条记录？" close={()=>{if(!deletion.isPending)ask(null)}}>
            <p className="my-4 break-words text-sm">{deleting.date} · {deleting.category} · {fmt(deleting.amount)}<br/>{deleting.note}</p>
            {deletion.isError&&<p role="alert">删除失败，请重试。</p>}
            <div className="grid grid-cols-2 gap-3">
              <button disabled={deletion.isPending} className={cancel} onClick={()=>ask(null)}>取消</button>
              <button disabled={deletion.isPending} aria-label="确定删除这条记录" className="rounded-full bg-[var(--clay)] text-sm text-white" onClick={()=>deletion.mutate(deleting)}>确认删除</button>
            </div>
          </Center>}
          {visible.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center px-4 text-center">
              <NotebookPen size={28} aria-hidden className="text-[var(--dim)]" />
              <p className="mt-2.5 text-sm leading-relaxed text-[var(--dim)]">
                {dayRecords.length?"流水已隐藏，可在「我的 → 隐藏显示」恢复。":selectedDate === today
                  ? "今天还没有账单。点上面「记一笔」，把今天花的第一笔记下来吧。"
                  : `${shortDateLabel(selectedDate, today)}没有账单，换一天看看，或者点上面「记一笔」补上。`}
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border)]">
              {visible.map((r) => {
                      const meta = categoryMeta(r.category, r.type);
                      const Icon = meta.Icon;
                      const isIncome = r.type === "收入";
                      const isTransfer = r.type === "转账";
                      const isCalibrate = r.type === "校准";
                      const timeLabel = timeFromCreatedAt(r.createdAt);
                      const fromName = accountNameById(snapshot, r.accountId);
                      const toName = accountNameById(snapshot, r.toAccountId);
                      const accountLabel = isTransfer
                        ? fromName && toName
                          ? `${fromName} → ${toName}`
                          : (fromName ?? toName)
                        : fromName;
                      return (
                        <SwipeRow key={r.id} open={swiped===r.id} set={v=>swipe(v?r.id:null)}
                          hide={()=>hidden.change(r.id,true)} edit={()=>sheet.open(r)} remove={()=>{deletion.reset();ask(r)}}>
                          <button
                            type="button"
                            aria-label={`编辑记录 ${r.category}${accountLabel ? ` ${accountLabel}` : ""}${timeLabel ? ` ${timeLabel}` : ""}${r.note ? ` ${r.note}` : ""} ${isTransfer ? "转账" : isCalibrate ? "校准调整" : isIncome ? "收入" : "支出"} ${fmt(r.amount)}`}
                            aria-haspopup="dialog"
                            onClick={() => sheet.open(r)}
                            className={"record-row flex w-full items-center overflow-hidden text-left "+(swiped===r.id?"gap-1 [&>span:first-child]:hidden":"gap-4")}
                          >
                            <span
                              aria-hidden
                              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                              style={{ backgroundColor: `${meta.color}1f`, color: meta.color }}
                            >
                              <Icon size={19} aria-hidden />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-medium text-[var(--text)]">
                                {r.category || "其他"}
                                {accountLabel ? (
                                  <span className="ml-1.5 text-xs font-normal text-[var(--dim)]">
                                    {accountLabel}
                                  </span>
                                ) : null}
                              </span>
                              {timeLabel || r.note ? (
                                <span className="mt-0.5 flex min-w-0 items-center gap-1 text-[11px] text-[var(--dim)]">
                                  {timeLabel ? (
                                    <>
                                      <Clock size={12} aria-hidden className="shrink-0" />
                                      <span className="shrink-0 tabular-nums">{timeLabel}</span>
                                    </>
                                  ) : null}
                                  {r.note ? (
                                    <span className="min-w-0 truncate">
                                      {timeLabel ? `· ${r.note}` : r.note}
                                    </span>
                                  ) : null}
                                </span>
                              ) : null}
                            </span>
                            <span
                              className={`shrink-0 font-[family-name:var(--font-ledger)] text-[15px] font-semibold ${
                                isTransfer || isCalibrate
                                  ? "text-[#3e7cb1]"
                                  : isIncome
                                    ? "text-[var(--accent)]"
                                    : "text-[var(--clay)]"
                              }`}
                            >
                              {isTransfer
                                ? ""
                                : isCalibrate
                                  ? r.category === "校准调减"
                                    ? "-"
                                    : "+"
                                  : isIncome
                                    ? "+"
                                    : "-"}
                              {fmt(r.amount)}
                            </span>
                          </button>
                        </SwipeRow>
                      );
              })}
            </ul>
          )}
        </div>
      </section>
      {sheet.sheet ? (
        <BottomSheet
          key={sheet.sheet.nonce}
          title={sheet.sheet.payload ? "编辑记录" : "记一笔"}
          closing={sheet.closing}
          busy={sheet.busy}
          onClose={() => sheet.close(sheet.sheet?.nonce)}
        >
          <RecordEditForm
            snapshot={snapshot}
            initial={sheet.sheet.payload}
            defaultDate={selectedDate}
            onClose={() => sheet.close(sheet.sheet?.nonce)}
            onBusyChange={sheet.setBusy}
          />
        </BottomSheet>
      ) : null}
      {monthPicker.sheet ? (
        <BottomSheet
          key={monthPicker.sheet.nonce}
          title="选择月份"
          closing={monthPicker.closing}
          busy={monthPicker.busy}
          onClose={() => monthPicker.close(monthPicker.sheet?.nonce)}
        >
          <MonthPicker
            selectedMonth={selectedMonth}
            currentMonth={currentMonth}
            monthsWithRecords={monthsWithRecords}
            onPick={pickMonth}
          />
        </BottomSheet>
      ) : null}
    </div>
  );
}

// --- 统计 （支出 / 收入切换，2026-12-22) ------------------------------
// A 支出 / 收入 toggle sits at the top of the 统计 tab (default 支出）.
// 支出统计 keeps its full structure (below). The 收入 side is two
// separate cards, never merged (2026-12-22): 工资入账 on top (a
// simplified reuse of the 工资入账二级页 content: year switcher, year
// total, 12 stacked monthly bars, tap a month for 基本工资 + 考核奖）
// and 收入统计 below it — deliberately NOT a mirror of 支出统计，
// only 周/月/年， the total, and a 12-bar chart of this year's monthly
// records income (tap a bar for that month's amount, no 二级页）.
//
// 支出统计 data: the records table's 支出 rows only. 周/月/年 switcher
// （本周/本月/本年， default 月） drives everything in the card: total,
// 日均， 最大一笔， 花得最多的分类， the category treemap, and the bar
// comparison （周：本周 7 天；月：近 6 个月；年：今年 12 个月）. The
// treemap is always shown — the eye beside the title was removed at
// the user's request (2026-12-22), along with its item in
// 我的「隐藏显示」. The 分类占比条 list lives in the 二级页「分类占比」
// (2026-12-22): tapping the treemap opens it, carrying the current
// 周/月/年 period. The whole 统计 tab fits one screen without
// scrolling (2026-12-22, like 总览/记账）: the toggle plus the card(s)
// fill .page-fit height, spacing is compressed and the treemap (or
// the two income cards' bars) flexes to whatever height is left.

type StatsPeriod = "week" | "month" | "year";

function dateToUtcMs(date: string): number {
  const [y = 1970, m = 1, d = 1] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}

function utcMsToDate(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function addDays(date: string, days: number): string {
  return utcMsToDate(dateToUtcMs(date) + days * 86400000);
}

function monthKeyAdd(month: string, delta: number): string {
  const [y = 1970, m = 1] = month.split("-").map(Number);
  const total = y * 12 + (m - 1) + delta;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`;
}

function fmtPct(part: number, whole: number): string {
  if (whole <= 0) return "0%";
  const v = (part / whole) * 100;
  return `${v >= 10 || Number.isInteger(v) ? Math.round(v) : v.toFixed(1)}%`;
}

// Squarified treemap layout in a 100×68 box (roughly the card's inner
// aspect on a phone): each rectangle's area is exactly its share of the
// period total, rows are packed to keep blocks as square as possible.
type TreemapBlock = {
  name: string;
  amount: number;
  x: number;
  y: number;
  w: number;
  h: number;
};

function layoutTreemap(
  items: { name: string; amount: number }[],
  width = 100,
  height = 68,
): TreemapBlock[] {
  const total = items.reduce((s, i) => s + i.amount, 0);
  if (total <= 0) return [];
  const scaled = items.map((i) => ({
    name: i.name,
    amount: i.amount,
    area: (i.amount / total) * width * height,
  }));
  const blocks: TreemapBlock[] = [];
  let rect = { x: 0, y: 0, w: width, h: height };
  let row: typeof scaled = [];
  const worst = (r: typeof scaled, side: number): number => {
    const s = r.reduce((sum, i) => sum + i.area, 0);
    if (s <= 0 || side <= 0) return Infinity;
    const max = Math.max(...r.map((i) => i.area));
    const min = Math.min(...r.map((i) => i.area));
    return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
  };
  const layoutRow = (r: typeof scaled) => {
    const s = r.reduce((sum, i) => sum + i.area, 0);
    if (rect.w >= rect.h) {
      const rowW = s / rect.h;
      let cy = rect.y;
      for (const i of r) {
        const bh = i.area / rowW;
        blocks.push({ name: i.name, amount: i.amount, x: rect.x, y: cy, w: rowW, h: bh });
        cy += bh;
      }
      rect = { x: rect.x + rowW, y: rect.y, w: rect.w - rowW, h: rect.h };
    } else {
      const rowH = s / rect.w;
      let cx = rect.x;
      for (const i of r) {
        const bw = i.area / rowH;
        blocks.push({ name: i.name, amount: i.amount, x: cx, y: rect.y, w: bw, h: rowH });
        cx += bw;
      }
      rect = { x: rect.x, y: rect.y + rowH, w: rect.w, h: rect.h - rowH };
    }
  };
  for (const item of scaled) {
    const side = Math.min(rect.w, rect.h);
    if (row.length === 0 || worst([...row, item], side) <= worst(row, side)) {
      row.push(item);
    } else {
      layoutRow(row);
      row = [item];
    }
  }
  if (row.length > 0) layoutRow(row);
  return blocks;
}

function expenseRange(period: StatsPeriod, today: string, selected?: string) {
  const monday = addDays(today, -((new Date(dateToUtcMs(today)).getUTCDay() + 6) % 7));
  const current = period === "week" ? monday : period === "month" ? today.slice(0, 7) + "-01" : today.slice(0, 4) + "-01-01";
  const start = selected ?? current;
  const end = period === "week" ? addDays(start, 6)
    : period === "month" ? addDays(monthKeyAdd(start.slice(0, 7), 1) + "-01", -1)
    : start.slice(0, 4) + "-12-31";
  const isCurrent = start === current;
  const elapsedDays = (dateToUtcMs(isCurrent ? today : end) - dateToUtcMs(start)) / 86400000 + 1;
  const unit = { week: "周", month: "月", year: "年" }[period];
  const prefix = isCurrent ? "本" + unit + " · " : "";
  const year = start.slice(0, 4);
  const label = prefix + (period === "week" ? weekDates(start)
    : period === "month" ? year + "年" + Number(start.slice(5, 7)) + "月" : year + "年");
  return { period, start, end, current, isCurrent, label, elapsedDays, emptyText: "该时段暂无支出记录" };
}

function weekDates(start: string) {
  const end = addDays(start, 6);
  const md = (date: string) => Number(date.slice(5, 7)) + "月" + Number(date.slice(8)) + "日";
  const endYear = end.slice(0, 4) === start.slice(0, 4) ? "" : end.slice(0, 4) + "年";
  return start.slice(0, 4) + "年" + md(start) + "–" + endYear + md(end);
}

type ExpenseRange = ReturnType<typeof expenseRange>;

function expensePeriodData(snapshot: Snapshot, range: ExpenseRange) {
  const today = todayShanghai();
  const expenses = (snapshot.records ?? []).filter((r) => r.type === "支出" && r.date <= today);
  const inPeriod = expenses.filter((r) => r.date >= range.start && r.date <= range.end);
  const total = Math.round(inPeriod.reduce((s, r) => s + r.amount, 0) * 100) / 100;
  const byCategory = new Map<string, number>();
  for (const r of inPeriod) {
    byCategory.set(r.category || "其他", (byCategory.get(r.category || "其他") ?? 0) + r.amount);
  }
  const categories = [...byCategory.entries()]
    .map(([name, amount]) => ({ name, amount: Math.round(amount * 100) / 100 }))
    .sort((a, b) => b.amount - a.amount);
  return { today, expenses, inPeriod, total, categories };
}

function StatsTimeButton({ label, expanded, onClick }: {
  label: string;
  expanded: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-haspopup="true"
      aria-expanded={expanded}
      onClick={onClick}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--surface-alt)] text-[var(--dim)] focus-visible:outline-2"
    >
      <ChevronDown
        size={16}
        aria-hidden
        className={`transition-transform duration-300 ${expanded ? "rotate-180" : ""}`}
      />
    </button>
  );
}

function ExpenseTimePicker({ range, today, expenses, onPick }: {
  range: ExpenseRange;
  today: string;
  expenses: RecordItem[];
  onPick: (start: string) => void;
}) {
  const picker = useBubble();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!picker.expanded) return;
    const outside = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) picker.close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") picker.close();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [picker.expanded, picker.close]);

  const pick = (start: string) => {
    onPick(start);
    picker.close();
  };
  const week = range.period === "week";
  const year = Number(today.slice(0, 4));
  const earliest = expenses.reduce((first, r) => r.date < first ? r.date : first, today);
  const count = week
    ? Math.max(6, Math.ceil((dateToUtcMs(range.current) - dateToUtcMs(earliest)) / 604800000) + 1)
    : Math.max(5, year - Number(earliest.slice(0, 4)) + 1);
  return (
    <div ref={ref} className="relative shrink-0">
      <StatsTimeButton
        label={`选择支出统计时间，当前${range.label}`}
        expanded={picker.expanded}
        onClick={picker.toggle}
      />
      {picker.mounted && (
        <div
          role="group"
          aria-label="选择支出统计时间"
          aria-hidden={picker.closing}
          className={`${picker.closing ? "popover-closing pointer-events-none" : "popover-in"} absolute right-0 top-[calc(100%+8px)] z-40 w-64 max-w-[calc(100vw-4.5rem)] rounded-2xl border border-white/70 bg-white/95 p-2 shadow-[0_16px_40px_rgba(43,38,32,0.18)] backdrop-blur-xl`}
        >
          <span aria-hidden className="absolute -top-[7px] right-[9px] size-3.5 rotate-45 border-l border-t border-white/70 bg-white/95" />
          <div className="relative max-h-[min(16rem,45dvh)] overflow-y-auto overscroll-contain">
            {range.period === "month" ? (
              <MonthPicker
                expense
                selectedMonth={range.start.slice(0, 7)}
                currentMonth={today.slice(0, 7)}
                monthsWithRecords={new Set(expenses.map((r) => r.date.slice(0, 7)))}
                onPick={(month) => pick(month + "-01")}
              />
            ) : Array.from({length: count}, (_, i) => {
              const start = week ? addDays(range.current, -7 * i) : (year - i) + "-01-01";
              const selected = start === range.start;
              const label = week ? weekDates(start) : (year - i) + "年";
              const hint = week ? ["本周", "上周"][i] : i === 0 ? "今年" : "";
              return (
                <button
                  key={start}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => pick(start)}
                  className={`flex min-h-10 w-full items-center justify-between gap-1 rounded-xl px-2 text-left ${week ? "text-xs max-[370px]:text-[11px]" : "text-sm"} ${selected ? "bg-[var(--surface-alt)] font-semibold text-[var(--clay)]" : "text-[var(--text)]"}`}
                >
                  <span className="whitespace-nowrap">{label}</span>
                  {hint && <span className="ml-auto shrink-0 text-xs text-[var(--dim)] max-[370px]:hidden">{hint}</span>}
                  {selected && <Check size={14} aria-hidden className="shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// Measure the rendered font and icon sizes. The label never participates in
// sizing the tile, including while the viewport changes or fonts load.
function ExpenseTile({ block, total }: { block: TreemapBlock; total: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const { color, Icon } = categoryMeta(block.name, "支出");
  const amount = fmt(block.amount);
  const share = fmtPct(block.amount, total);

  useLayoutEffect(() => {
    const tile = ref.current!;
    const layouts = Array.from(tile.children) as HTMLElement[];
    const fit = () => {
      const width = tile.clientWidth;
      const height = tile.clientHeight;
      const best = layouts.find((layout) =>
        layout.offsetHeight <= height && layout.offsetWidth <= width &&
        Array.from(layout.children).every((part) => part.getBoundingClientRect().width <= layout.getBoundingClientRect().width)
      );
      for (const layout of layouts) {
        layout.style.visibility = layout === best ? "visible" : "hidden";
      }
    };
    const observer = new ResizeObserver(fit);
    observer.observe(tile);
    for (const layout of layouts) {
      observer.observe(layout);
      for (const part of Array.from(layout.children)) observer.observe(part);
    }
    fit();
    return () => observer.disconnect();
  }, [block.name, amount, share]);

  return (
    <span
      ref={ref}
      aria-hidden
      className="absolute flex items-center justify-center overflow-hidden whitespace-nowrap rounded-xl text-[var(--text)]"
      style={{
        left: `calc(${block.x}% + 2px)`,
        top: `calc(${(block.y / 68) * 100}% + 2px)`,
        width: `calc(${block.w}% - 4px)`,
        height: `calc(${(block.h / 68) * 100}% - 4px)`,
        backgroundColor: `${color}30`,
        border: `1px solid ${color}59`,
      }}
    >
      <span className="invisible absolute left-0 flex w-max flex-col px-2.5 py-1.5">
        <span className="flex items-center gap-1 text-[14px] font-medium">
          <Icon size={15} style={{ color }} />{block.name}
        </span>
        <span className="mt-0.5 font-[family-name:var(--font-ledger)] text-[16px] font-semibold">{amount}</span>
        <span className="text-[11px] text-[var(--dim)]">{share}</span>
      </span>
      {/* Compact rows can stack, but no individual label may wrap.
          Drop amount, then name, then percentage, then the icon. */}
      {[4, 3, 2, 1, 0].map((count) => (
        <span
          key={count}
          className="invisible absolute flex w-max max-w-full flex-wrap items-center justify-center gap-x-1 gap-y-0.5 text-center leading-tight [&>*]:shrink-0"
        >
          <Icon size={count ? 12 : 9} style={{ color }} />
          {count >= 3 && <span className="text-[12px] font-medium leading-tight">{block.name}</span>}
          {count >= 4 && <span className="font-[family-name:var(--font-ledger)] text-[13px] font-semibold leading-tight">{amount}</span>}
          {count >= 2 && <span className="text-[11px] leading-tight text-[var(--dim)]">{share}</span>}
        </span>
      ))}
    </span>
  );
}

function ExpenseStatsSection({
  snapshot,
  onOpenCategoryShare,
}: {
  snapshot: Snapshot;
  // 点树状图进二级页「分类占比」，带上当前周/月/年。
  onOpenCategoryShare: (range: ExpenseRange) => void;
}) {
  const [period, setPeriod] = useState<StatsPeriod>("month");
  const [pickedBar, setPickedBar] = useState<string | null>(null);
  const [starts, setStarts] = useState<Partial<Record<StatsPeriod, string>>>({});
  const range = expenseRange(period, todayShanghai(), starts[period]);
  const { today, expenses, inPeriod, total, categories } = expensePeriodData(snapshot, range);
  const anchor = range.start.slice(0, 7);
  const dailyAvg = range.elapsedDays > 0 ? total / range.elapsedDays : 0;
  const biggest = inPeriod.reduce<RecordItem | null>(
    (best, r) => (best === null || r.amount > best.amount ? r : best),
    null,
  );
  const topCategory = categories[0] ?? null;
  const blocks = layoutTreemap(categories);

  // Bar comparison follows the period: week = 7 days, month = last 6
  // months, year = this year's 12 months. Heights are proportional from
  // a zero baseline; tapping a bar names its exact amount below.
  const bars: { key: string; label: string; detail: string; amount: number; current: boolean }[] =
    period === "week"
      ? Array.from({ length: 7 }, (_, i) => {
          const date = addDays(range.start, i);
          const amount = expenses
            .filter((r) => r.date === date)
            .reduce((s, r) => s + r.amount, 0);
          return {
            key: date,
            label: `周${"一二三四五六日"[i] ?? ""}`,
            detail: `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`,
            amount: Math.round(amount * 100) / 100,
            current: date === today,
          };
        })
      : period === "month"
        ? Array.from({ length: 6 }, (_, i) => {
            const month = monthKeyAdd(anchor, i - 5);
            const amount = expenses
              .filter((r) => r.date.startsWith(month))
              .reduce((s, r) => s + r.amount, 0);
            return {
              key: month,
              label: `${Number(month.slice(5, 7))}月`,
              detail: `${month.slice(0, 4)}年${Number(month.slice(5, 7))}月`,
              amount: Math.round(amount * 100) / 100,
              current: month === anchor,
            };
          })
        : Array.from({ length: 12 }, (_, i) => {
            const month = `${anchor.slice(0, 4)}-${String(i + 1).padStart(2, "0")}`;
            const amount = expenses
              .filter((r) => r.date.startsWith(month))
              .reduce((s, r) => s + r.amount, 0);
            return {
              key: month,
              label: `${i + 1}月`,
              detail: `${anchor.slice(0, 4)}年${i + 1}月`,
              amount: Math.round(amount * 100) / 100,
              current: month === today.slice(0, 7),
            };
          });
  const barMax = Math.max(...bars.map((b) => b.amount), 0);
  const picked = bars.find((b) => b.key === pickedBar) ?? bars.find((b) => b.current)
    ?? bars.find((b) => b.amount === barMax);
  const barTitle =
    period === "week" ? (range.isCurrent ? "本周每天支出" : "该周每天支出")
    : period === "month" ? "近 6 个月支出"
    : range.isCurrent ? "今年每月支出" : anchor.slice(0, 4) + "年每月支出";
  const showBarValues = period !== "year";

  const periodOptions: { id: StatsPeriod; label: string; aria: string }[] = [
    { id: "week", label: "周", aria: "查看本周支出统计" },
    { id: "month", label: "月", aria: "查看本月支出统计" },
    { id: "year", label: "年", aria: "查看本年支出统计" },
  ];

  return (
    <section
      aria-label="支出统计"
      className="glass card-press flex min-h-min flex-1 flex-col rounded-[var(--radius)] px-5 py-4 max-[370px]:px-3"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-1.5 font-[family-name:var(--font-ledger)] text-lg font-semibold text-[var(--text)]">
          <TrendingDown size={18} aria-hidden className="text-[var(--clay)]" />
          支出统计
        </h2>
        <div
          role="group"
          aria-label="支出统计周期"
          className="ml-auto flex shrink-0 rounded-full bg-[var(--surface-alt)] p-1"
        >
          {periodOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-label={opt.aria}
              aria-pressed={period === opt.id}
              onClick={() => {
                setPeriod(opt.id);
                setPickedBar(null);
              }}
              className={
                period === opt.id
                  ? "rounded-full bg-white px-3.5 py-1 text-sm font-semibold text-[var(--clay)] shadow-sm transition-all duration-300"
                  : "rounded-full px-3.5 py-1 text-sm text-[var(--dim)] transition-all duration-300"
              }
            >
              {opt.label}
            </button>
          ))}
        </div>
        <ExpenseTimePicker
          key={period}
          range={range}
          today={today}
          expenses={expenses}
          onPick={(start) => {
            setStarts((old) => ({ ...old, [period]: start === range.current ? undefined : start }));
            setPickedBar(null);
          }}
        />
      </div>
      <p className="mt-1 text-xs text-[var(--dim)]">{range.label}</p>

      {expenses.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center text-center">
          <ChartColumn size={28} aria-hidden className="mx-auto text-[var(--dim)]" />
          <p className="mt-2.5 text-sm leading-relaxed text-[var(--dim)]">
            还没有支出记录。
            <br />
            去记账页记一笔，这里就会画出分类占比和每月对比。
          </p>
        </div>
      ) : (
        <>
          <div className="mt-2 flex shrink-0 items-end gap-3">
            <span className="font-[family-name:var(--font-ledger)] text-3xl font-semibold leading-none text-[var(--clay)]">
              <AnimatedMoney value={total} />
            </span>
            <span className="pb-0.5 text-sm text-[var(--dim)]">
              {range.isCurrent ? { week: "本周", month: "本月", year: "本年" }[period] : ""}共 {inPeriod.length} 笔
            </span>
          </div>

          <div className="mt-3 grid shrink-0 grid-cols-3 gap-2.5 max-[370px]:gap-1">
            <div className="rounded-xl bg-[var(--surface-alt)] px-3 py-2 max-[370px]:px-1.5">
              <div className="flex items-center gap-1 text-[11px] text-[var(--dim)]">
                <CalendarDays size={13} aria-hidden />
                日均支出
              </div>
              <div className="mt-1 font-[family-name:var(--font-ledger)] text-base font-semibold text-[var(--text)]">
                <AnimatedMoney value={Math.round(dailyAvg * 100) / 100} />
              </div>
              <div className="mt-0.5 text-[10px] text-[var(--dim)]">按{range.isCurrent ? "已过" : ""} {range.elapsedDays} 天算</div>
            </div>
            <div className="rounded-xl bg-[var(--surface-alt)] px-3 py-2 max-[370px]:px-1.5">
              <div className="flex items-center gap-1 text-[11px] text-[var(--dim)]">
                <ReceiptText size={13} aria-hidden />
                最大一笔
              </div>
              <div className="mt-1 font-[family-name:var(--font-ledger)] text-base font-semibold text-[var(--text)]">
                {biggest ? <AnimatedMoney value={biggest.amount} /> : "—"}
              </div>
              <div className="mt-0.5 truncate text-[10px] text-[var(--dim)]">
                {biggest
                  ? `${biggest.category || "其他"} · ${Number(biggest.date.slice(5, 7))}月${Number(biggest.date.slice(8, 10))}日${biggest.note ? ` · ${biggest.note}` : ""}`
                  : "还没有"}
              </div>
            </div>
            <div className="rounded-xl bg-[var(--surface-alt)] px-3 py-2 max-[370px]:px-1.5">
              <div className="flex items-center gap-1 text-[11px] text-[var(--dim)]">
                <Crown size={13} aria-hidden />
                花得最多
              </div>
              <div className="mt-1 truncate text-base font-semibold text-[var(--text)]">
                {topCategory ? topCategory.name : "—"}
              </div>
              <div className="mt-0.5 truncate text-[10px] text-[var(--dim)]">
                {topCategory ? `${fmt(topCategory.amount)} · 占 ${fmtPct(topCategory.amount, total)}` : "还没有"}
              </div>
            </div>
          </div>

          {/* 分类树状图常显，整图可点，进二级页「分类占比」看占比条。 */}
          {total <= 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center text-center">
              <ChartColumn size={26} aria-hidden className="mx-auto text-[var(--dim)]" />
              <p className="mt-2 text-sm text-[var(--dim)]">{range.emptyText}，下面的对比还在。</p>
            </div>
          ) : (
            <>
              <button
                type="button"
                aria-label="分类树状图，查看分类占比条"
                aria-describedby="expense-share-map"
                onClick={() => onOpenCategoryShare(range)}
                className="mt-3 flex min-h-32 w-full flex-1 flex-col text-left"
              >
                <span className="flex shrink-0 items-center justify-between gap-3">
                  <span className="text-sm font-medium text-[var(--text)]">分类树状图</span>
                  <span className="flex items-center gap-0.5 text-xs font-medium text-[var(--clay)]">
                    查看占比
                    <ChevronRight size={14} aria-hidden />
                  </span>
                </span>
                <span
                  id="expense-share-map"
                  role="img"
                  aria-label={`分类占比树状图：${categories
                    .map((c) => `${c.name} ${fmt(c.amount)}，占 ${fmtPct(c.amount, total)}`)
                    .join("；")}`}
                  className="relative mt-1.5 block min-h-24 w-full flex-1"
                >
                  {blocks.map((block) => (
                    <ExpenseTile key={block.name} block={block} total={total} />
                  ))}
                </span>
              </button>
            </>
          )}

          <div className="mt-3 shrink-0 border-t border-[var(--border)] pt-3">
            <div className="flex items-baseline justify-between gap-1">
              <h3 className="shrink-0 text-sm font-medium text-[var(--text)] max-[370px]:text-xs">{barTitle}</h3>
              {picked ? (
                <span className="text-right text-xs text-[var(--dim)] max-[370px]:text-[11px]" aria-live="polite">
                  {picked.detail}支出{" "}
                  <span className="font-[family-name:var(--font-ledger)] font-semibold text-[var(--clay)]">
                    {fmt(picked.amount)}
                  </span>
                </span>
              ) : null}
            </div>
            <div data-year-bars={period === "year" ? "" : undefined} className={`mt-2 flex h-24 items-end ${period === "year" ? "gap-0.5" : "gap-1.5"}`}>
              {bars.map((bar) => {
                const heightPct = barMax > 0 ? (bar.amount / barMax) * 100 : 0;
                const selected = picked?.key === bar.key;
                return (
                  <button
                    key={bar.key}
                    type="button"
                    aria-label={`${bar.detail}支出 ${fmt(bar.amount)}`}
                    aria-pressed={selected}
                    onClick={() => setPickedBar(bar.key)}
                    className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                  >
                    {showBarValues ? (
                      <span className="max-w-full truncate text-[10px] leading-tight text-[var(--dim)]">
                        {bar.amount > 0 ? fmt(Math.round(bar.amount)) : ""}
                      </span>
                    ) : null}
                    <span
                      className="w-full max-w-9 rounded-t-md transition-all duration-500 ease-out"
                      style={{
                        height: `${Math.max(heightPct, bar.amount > 0 ? 4 : 1.5)}%`,
                        minHeight: bar.amount > 0 ? 6 : 3,
                        backgroundColor: bar.current
                          ? "var(--clay)"
                          : selected
                            ? "rgba(192, 86, 63, 0.65)"
                            : "rgba(192, 86, 63, 0.32)",
                      }}
                    />
                    <span
                      data-bar-label=""
                      className={
                        bar.current
                          ? "text-[11px] font-semibold leading-tight text-[var(--clay)]"
                          : "text-[11px] leading-tight text-[var(--dim)]"
                      }
                    >
                      {bar.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </section>
  );
}

// 工资入账 (the upper of the two 收入 cards): a simplified reuse of
// the 工资入账二级页 content (SalarySection) — ‹ 年份 › switcher over
// the years present in the data, the year's total take-home, then 12
// stacked monthly bars （基本工资 green under 考核奖 amber, like the
// 二级页's horizontal bars turned upright to share the one screen).
// Tapping a month shows its 基本工资 + 考核奖 split under the chart;
// unrecorded months keep a grey slot and read 未记录. Display only —
// adding/editing salary stays in the 二级页 (总览「收入」快捷按键）.
function SalaryStatsCard({ snapshot }: { snapshot: Snapshot }) {
  const rows = snapshot.salary;
  const sorted = rows
    ? [...rows].sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0))
    : [];
  const [pickedYear, setPickedYear] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const today = todayShanghai();

  const years: string[] = [];
  for (const m of sorted) {
    const y = m.month.slice(0, 4);
    if (!years.includes(y)) years.push(y);
  }
  const year =
    pickedYear && years.includes(pickedYear)
      ? pickedYear
      : (years[years.length - 1] ?? today.slice(0, 4));
  const yearIdx = years.indexOf(year);
  const yearRows = sorted.filter((m) => m.month.startsWith(year));
  const byMonth = new Map<number, SalaryMonth>();
  for (const m of yearRows) byMonth.set(Number(m.month.slice(5, 7)), m);
  const yearTotal = yearRows.reduce((s, m) => s + salaryTotal(m), 0);
  const maxTotal = Math.max(...yearRows.map(salaryTotal), 1);
  const latest = yearRows[yearRows.length - 1] ?? null;
  const selected =
    selectedMonth !== null && selectedMonth.startsWith(year)
      ? (byMonth.get(Number(selectedMonth.slice(5, 7))) ?? null)
      : latest;
  const selectedKey = selectedMonth?.startsWith(year)
    ? selectedMonth
    : (latest?.month ?? null);
  const switchYear = (next: string) => {
    setPickedYear(next);
    setSelectedMonth(null);
  };

  return (
    <section
      aria-label="工资入账"
      className="glass card-press flex min-h-0 flex-[57] flex-col rounded-[var(--radius)] px-5 py-4"
    >
      <div className="flex shrink-0 items-center justify-between gap-3">
        <h2 className="flex items-center gap-1.5 font-[family-name:var(--font-ledger)] text-lg font-semibold text-[var(--text)]">
          <Wallet size={18} aria-hidden className="text-[var(--accent)]" />
          工资入账
        </h2>
        {years.length > 0 ? (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              aria-label="查看上一年工资"
              disabled={yearIdx <= 0}
              onClick={() => switchYear(years[yearIdx - 1]!)}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border)] text-[var(--text)] disabled:opacity-35"
            >
              <ChevronLeft size={18} aria-hidden />
            </button>
            <span
              className="min-w-14 whitespace-nowrap text-center font-[family-name:var(--font-ledger)] text-sm font-semibold text-[var(--text)]"
              aria-live="polite"
            >
              {year}年
            </span>
            <button
              type="button"
              aria-label="查看下一年工资"
              disabled={yearIdx >= years.length - 1}
              onClick={() => switchYear(years[yearIdx + 1]!)}
              className="flex h-8 w-8 items-center justify-center rounded-full border border-[var(--border)] text-[var(--text)] disabled:opacity-35"
            >
              <ChevronRight size={18} aria-hidden />
            </button>
          </div>
        ) : null}
      </div>

      {sorted.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center text-center">
          <Wallet size={26} aria-hidden className="mx-auto text-[var(--dim)]" />
          <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
            还没有工资记录。
            <br />
            在总览点「收入」就能记下第一个月的工资。
          </p>
        </div>
      ) : (
        <>
          <div className="mt-2 flex shrink-0 items-end gap-3">
            <span className="font-[family-name:var(--font-ledger)] text-3xl font-semibold leading-none text-[var(--accent)]">
              <AnimatedMoney value={yearTotal} />
            </span>
            <span className="whitespace-nowrap pb-0.5 text-sm text-[var(--dim)]">
              年总工资 · 已记录 {yearRows.length} 个月
            </span>
          </div>

          {/* 12 根月柱：基本工资（绿）在下、考核奖（黄）在上堆叠，
              点月份在图下看拆分。 */}
          <div data-year-bars="" className="mt-3 flex min-h-0 flex-1 items-end gap-0.5">
            {Array.from({ length: 12 }, (_, i) => i + 1).map((mm) => {
              const monthKey = `${year}-${String(mm).padStart(2, "0")}`;
              const m = byMonth.get(mm);
              const total = m ? salaryTotal(m) : 0;
              const bonus = m?.assessmentBonus ?? 0;
              const isSelected = monthKey === selectedKey;
              const isCurrent = monthKey === today.slice(0, 7);
              return (
                <button
                  key={monthKey}
                  type="button"
                  aria-label={
                    m
                      ? `${year}年${mm}月工资 ${fmt(total)}，查看基本工资和考核奖`
                      : `${year}年${mm}月工资未记录`
                  }
                  aria-pressed={isSelected}
                  onClick={() => setSelectedMonth(monthKey)}
                  className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                >
                  {m ? (
                    <span
                      className="flex w-full max-w-9 flex-col overflow-hidden rounded-t-md transition-all duration-500 ease-out"
                      style={{
                        height: `${Math.max((total / maxTotal) * 100, 4)}%`,
                        minHeight: 6,
                      }}
                    >
                      {bonus > 0 ? (
                        <span
                          className="w-full shrink-0"
                          style={{
                            height: `${(bonus / total) * 100}%`,
                            backgroundColor: isSelected
                              ? "var(--amber)"
                              : "rgba(217, 119, 6, 0.55)",
                          }}
                        />
                      ) : null}
                      <span
                        className="w-full flex-1"
                        style={{
                          backgroundColor: isSelected
                            ? "var(--accent)"
                            : "rgba(29, 92, 77, 0.55)",
                        }}
                      />
                    </span>
                  ) : (
                    <span
                      className="w-full max-w-9 rounded-t-md bg-[var(--surface-alt)]"
                      style={{ height: "1.5%", minHeight: 3 }}
                    />
                  )}
                  <span data-bar-label=""
                    className={
                      isCurrent
                        ? "whitespace-nowrap text-[11px] font-semibold leading-tight text-[var(--accent)]"
                        : "whitespace-nowrap text-[11px] leading-tight text-[var(--dim)]"
                    }
                  >
                    {mm}月
                  </span>
                </button>
              );
            })}
          </div>

          {/* 底部说明简略成一行（年份在右上切换器已显示，不重复；
              标签缩成基本/考核），省下的一行高度补给收入统计卡。 */}
          <p
            className="mt-2 shrink-0 truncate whitespace-nowrap border-t border-[var(--border)] pt-2 text-[13px] leading-5 text-[var(--text)]"
            aria-live="polite"
          >
            {selected ? (
              <>
                {Number(selected.month.slice(5, 7))}月实发{" "}
                <strong>{fmt(salaryTotal(selected))}</strong>
                <span className="text-[var(--dim)]">
                  {" = "}
                  <span
                    aria-hidden
                    className="mr-0.5 inline-block h-2 w-2 rounded-[2px] bg-[var(--accent)] align-[-1px]"
                  />
                  基本 {fmt(selected.basePay)}
                  {selected.assessmentBonus !== null ? (
                    <>
                      {" + "}
                      <span
                        aria-hidden
                        className="mr-0.5 inline-block h-2 w-2 rounded-[2px] bg-[var(--amber)] align-[-1px]"
                      />
                      考核 {fmt(selected.assessmentBonus)}
                    </>
                  ) : (
                    "（无考核奖）"
                  )}
                </span>
              </>
            ) : selectedKey ? (
              <span className="text-[var(--dim)]">
                {Number(selectedKey.slice(5, 7))}月：未记录
              </span>
            ) : null}
          </p>
        </>
      )}
    </section>
  );
}

// 收入统计 (the lower of the two 收入 cards; simplified, deliberately
// not a mirror of 支出统计）: 周/月/年 + 总收入， then a bar chart that
// follows the picked period (2026-12-22): 周 = 那周 7 天每天一根柱，
// 月 = 那月按周汇总（1–7日 / 8–14日 / … 4–5 根，点起来不挤），
// 年 = 那年 1–12 月 12 根柱。Tap a bar to see that slice's amount
// on the bar itself (a small pill at the bar top, 2026-12-22 — it
// used to sit above the chart); the total above always matches the
// same period.
// The small chevron at the right of the period-label row opens a
// bubble popover directly under it (2026-12-22) to pick which week /
// month / year to look at (defaults 本周/本月/今年； each mode keeps
// its own pick, tapping outside or picking a slice closes the
// bubble). No 日均 / 最大一笔 / 最多分类， no treemap or share bars,
// and no 二级页. Records type=收入 only — 工资 is NOT merged in, it
// has its own card above (SalaryStatsCard).
function IncomeStatsSection({ snapshot }: { snapshot: Snapshot }) {
  const [period, setPeriod] = useState<StatsPeriod>("month");
  const [pickedBar, setPickedBar] = useState<string | null>(null);
  // Which week / month / year each mode is showing; null = the
  // current one （本周/本月/今年）.
  const [weekStartSel, setWeekStartSel] = useState<string | null>(null);
  const [monthSel, setMonthSel] = useState<string | null>(null);
  const [yearSel, setYearSel] = useState<number | null>(null);
  const picker = useBubble();
  // 气泡里显示的模式在打开时定格：切周/月/年会顺手收起气泡，
  // 收起动画期间内容不跟着换，免得缩到一半内容跳变。
  const [bubblePeriod, setBubblePeriod] = useState<StatsPeriod>("month");
  // Year being browsed in the month grid (‹ 年份 › inside the bubble).
  const [pickerYear, setPickerYear] = useState<number | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const today = todayShanghai();
  const incomes = (snapshot.records ?? []).filter((r) => r.type === "收入");

  const dow = (new Date(dateToUtcMs(today)).getUTCDay() + 6) % 7; // Mon=0
  const currentWeekStart = addDays(today, -dow);
  const currentMonth = today.slice(0, 7);
  const currentYear = Number(today.slice(0, 4));
  const selWeekStart = weekStartSel ?? currentWeekStart;
  const selMonth = monthSel ?? currentMonth;
  const selYear = yearSel ?? currentYear;
  const isCurrent =
    period === "week"
      ? selWeekStart === currentWeekStart
      : period === "month"
        ? selMonth === currentMonth
        : selYear === currentYear;
  const range =
    period === "week"
      ? { start: selWeekStart, end: addDays(selWeekStart, 6) }
      : period === "month"
        ? { start: `${selMonth}-01`, end: `${selMonth}-31` }
        : { start: `${selYear}-01-01`, end: `${selYear}-12-31` };
  const inPeriod = incomes.filter(
    (r) => r.date >= range.start && r.date <= range.end,
  );
  const total =
    Math.round(inPeriod.reduce((s, r) => s + r.amount, 0) * 100) / 100;

  const fmtDate = (date: string) =>
    `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`;
  const fmtDateWithYear = (date: string) =>
    date.slice(0, 4) === String(currentYear)
      ? fmtDate(date)
      : `${date.slice(0, 4)}年${fmtDate(date)}`;
  const rangeLabel =
    period === "week"
      ? `${selWeekStart === currentWeekStart ? "本周 · " : selWeekStart === addDays(currentWeekStart, -7) ? "上周 · " : ""}${fmtDateWithYear(range.start)}–${fmtDate(range.end)}`
      : period === "month"
        ? `${isCurrent ? "本月 · " : ""}${selMonth.slice(0, 4)}年${Number(selMonth.slice(5, 7))}月`
        : `${isCurrent ? "本年 · " : ""}${selYear}年`;
  const emptyText =
    period === "week"
      ? isCurrent
        ? "这周暂无收入"
        : "这一周暂无收入"
      : period === "month"
        ? "这个月暂无收入"
        : isCurrent
          ? "今年暂无收入"
          : "这一年暂无收入";

  // 点气泡外面（或按 Esc）收起。
  useEffect(() => {
    if (!picker.expanded) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        pickerRef.current &&
        !pickerRef.current.contains(e.target as Node)
      ) {
        picker.close();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") picker.close();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
    // picker.close 读当前展开状态，展开/收起时重新绑定即可。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picker.expanded]);

  const pickSlice = (apply: () => void) => {
    apply();
    setPickedBar(null);
    picker.close();
  };

  const sumBetween = (start: string, end: string) =>
    Math.round(
      incomes
        .filter((r) => r.date >= start && r.date <= end)
        .reduce((s, r) => s + r.amount, 0) * 100,
    ) / 100;

  // Bars for the picked period, heights proportional from a zero
  // baseline. `current` marks the slice today falls in （今天 / 本周
  // 这一段 / 本月） and is the default picked bar.
  const bars: {
    key: string;
    label: string;
    detail: string;
    amount: number;
    current: boolean;
  }[] =
    period === "week"
      ? Array.from({ length: 7 }, (_, i) => {
          const date = addDays(range.start, i);
          return {
            key: date,
            label: `周${"一二三四五六日"[i] ?? ""}`,
            detail: fmtDateWithYear(date),
            amount: sumBetween(date, date),
            current: date === today,
          };
        })
      : period === "month"
        ? (() => {
            const month = selMonth;
            const monthNum = Number(selMonth.slice(5, 7));
            const todayDay = Number(today.slice(8, 10));
            const daysInMonth = new Date(
              Date.UTC(Number(selMonth.slice(0, 4)), monthNum, 0),
            ).getUTCDate();
            const slices: typeof bars = [];
            for (let startDay = 1; startDay <= daysInMonth; startDay += 7) {
              const endDay = Math.min(startDay + 6, daysInMonth);
              const pad = (n: number) => String(n).padStart(2, "0");
              slices.push({
                key: `${month}-${pad(startDay)}`,
                label: `${startDay}–${endDay}日`,
                detail: `${selMonth.slice(0, 4) === String(currentYear) ? "" : `${selMonth.slice(0, 4)}年`}${monthNum}月${startDay}日–${endDay}日`,
                amount: sumBetween(
                  `${month}-${pad(startDay)}`,
                  `${month}-${pad(endDay)}`,
                ),
                current:
                  isCurrent && todayDay >= startDay && todayDay <= endDay,
              });
            }
            return slices;
          })()
        : Array.from({ length: 12 }, (_, i) => {
            const month = `${selYear}-${String(i + 1).padStart(2, "0")}`;
            return {
              key: month,
              label: `${i + 1}月`,
              detail: `${selYear}年${i + 1}月`,
              amount: sumBetween(`${month}-01`, `${month}-31`),
              current: month === currentMonth,
            };
          });
  const barMax = Math.max(...bars.map((b) => b.amount), 0);
  // Default picked slice: the one today falls in, else (looking at a
  // past week/month/year) the tallest bar, so the amount on the bar
  // is the interesting one.
  const picked =
    bars.find((b) => b.key === pickedBar) ??
    bars.find((b) => b.current) ??
    bars.reduce<(typeof bars)[number] | undefined>(
      (best, b) => (best === undefined || b.amount > best.amount ? b : best),
      undefined,
    );
  // 周/月柱子少，每根柱顶都标金额（选中的那根用小药丸突出）；
  // 年 12 根太挤，只标选中的那根，药丸可以比柱子宽、居中溢出。
  const showBarValues = period !== "year";

  const periodOptions: { id: StatsPeriod; label: string; aria: string }[] = [
    { id: "week", label: "周", aria: "按周查看收入统计" },
    { id: "month", label: "月", aria: "按月查看收入统计" },
    { id: "year", label: "年", aria: "按年查看收入统计" },
  ];

  return (
    <section
      aria-label="收入统计"
      className="glass card-press flex min-h-0 flex-[53] flex-col rounded-[var(--radius)] px-5 py-4"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-1.5 font-[family-name:var(--font-ledger)] text-lg font-semibold text-[var(--text)]">
          <TrendingUp size={18} aria-hidden className="text-[var(--accent)]" />
          收入统计
        </h2>
        <div
          role="group"
          aria-label="收入统计周期"
          className="ml-auto flex shrink-0 rounded-full bg-[var(--surface-alt)] p-1"
        >
          {periodOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-label={opt.aria}
              aria-pressed={period === opt.id}
              onClick={() => {
                setPeriod(opt.id);
                setPickedBar(null);
                picker.close();
              }}
              className={
                period === opt.id
                  ? "rounded-full bg-white px-3.5 py-1 text-sm font-semibold text-[var(--accent)] shadow-sm transition-all duration-300"
                  : "rounded-full px-3.5 py-1 text-sm text-[var(--dim)] transition-all duration-300"
              }
            >
              {opt.label}
            </button>
          ))}
        </div>
        {/* 小箭头在标题行最右侧（卡片右上角）：点开在它正下方弹
            气泡框，按当前周/月/年模式选具体哪一周/哪一月/哪一年。 */}
        <div ref={pickerRef} className="relative shrink-0">
          <StatsTimeButton
            label={`选择收入统计时间，当前${rangeLabel}`}
            expanded={picker.expanded}
            onClick={() => {
              if (!picker.expanded) {
                setBubblePeriod(period);
                if (period === "month") {
                  setPickerYear(Number(selMonth.slice(0, 4)));
                }
              }
              picker.toggle();
            }}
          />
          {picker.mounted ? (
            <div
              aria-label="选择收入统计时间"
              className={`${picker.closing ? "popover-closing" : "popover-in"} absolute right-0 top-[calc(100%+8px)] z-40 w-64 rounded-2xl border border-white/70 bg-white/90 p-2 shadow-[0_16px_40px_rgba(43,38,32,0.18)] backdrop-blur-xl`}
            >
              {/* 小三角指向小箭头 */}
              <span
                aria-hidden
                className="absolute -top-[7px] right-[9px] h-3.5 w-3.5 rotate-45 border-l border-t border-white/70 bg-white/90"
              />
              {bubblePeriod === "week" ? (
                <div className="flex flex-col">
                  {Array.from({ length: 6 }, (_, i) => {
                    const start = addDays(currentWeekStart, -7 * i);
                    const end = addDays(start, 6);
                    const selected = start === selWeekStart;
                    const name =
                      i === 0 ? "本周" : i === 1 ? "上周" : `${i}周前`;
                    return (
                      <button
                        key={start}
                        type="button"
                        aria-label={`查看${name}收入统计，${fmtDateWithYear(start)}到${fmtDate(end)}`}
                        aria-pressed={selected}
                        onClick={() => pickSlice(() => setWeekStartSel(start))}
                        className={`flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-sm ${
                          selected
                            ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
                            : "text-[var(--text)]"
                        }`}
                      >
                        <span className="flex-1 text-left">{name}</span>
                        <span className="text-xs text-[var(--dim)]">
                          {fmtDateWithYear(start)}–{fmtDate(end)}
                        </span>
                        {selected ? (
                          <Check size={14} aria-hidden className="shrink-0" />
                        ) : (
                          <span aria-hidden className="w-3.5 shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : bubblePeriod === "month" ? (
                <>
                  <div className="flex items-center justify-between px-1 pb-1">
                    <button
                      type="button"
                      aria-label="上一年"
                      onClick={() =>
                        setPickerYear((pickerYear ?? currentYear) - 1)
                      }
                      className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--dim)]"
                    >
                      <ChevronLeft size={16} aria-hidden />
                    </button>
                    <span className="text-sm font-semibold text-[var(--text)]">
                      {pickerYear ?? currentYear}年
                    </span>
                    <button
                      type="button"
                      aria-label="下一年"
                      disabled={(pickerYear ?? currentYear) >= currentYear}
                      onClick={() =>
                        setPickerYear((pickerYear ?? currentYear) + 1)
                      }
                      className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--dim)] disabled:opacity-30"
                    >
                      <ChevronRight size={16} aria-hidden />
                    </button>
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {Array.from({ length: 12 }, (_, i) => {
                      const browseYear = pickerYear ?? currentYear;
                      const month = `${browseYear}-${String(i + 1).padStart(2, "0")}`;
                      const future = month > currentMonth;
                      const selected = month === selMonth;
                      return (
                        <button
                          key={month}
                          type="button"
                          disabled={future}
                          aria-label={`查看${browseYear}年${i + 1}月收入统计`}
                          aria-pressed={selected}
                          onClick={() => pickSlice(() => setMonthSel(month))}
                          className={`rounded-xl py-2 text-sm ${
                            selected
                              ? "bg-[var(--accent)] font-semibold text-white"
                              : future
                                ? "text-[var(--dim)] opacity-35"
                                : "text-[var(--text)]"
                          }`}
                        >
                          {i + 1}月
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : (
                <div className="flex flex-col">
                  {Array.from({ length: 5 }, (_, i) => {
                    const year = currentYear - i;
                    const selected = year === selYear;
                    return (
                      <button
                        key={year}
                        type="button"
                        aria-label={`查看${year}年收入统计`}
                        aria-pressed={selected}
                        onClick={() => pickSlice(() => setYearSel(year))}
                        className={`flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-sm ${
                          selected
                            ? "bg-[var(--accent-soft)] font-semibold text-[var(--accent)]"
                            : "text-[var(--text)]"
                        }`}
                      >
                        <span className="flex-1 text-left">{year}年</span>
                        {i === 0 ? (
                          <span className="text-xs text-[var(--dim)]">今年</span>
                        ) : null}
                        {selected ? (
                          <Check size={14} aria-hidden className="shrink-0" />
                        ) : (
                          <span aria-hidden className="w-3.5 shrink-0" />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>
      <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="min-w-0 break-all font-[family-name:var(--font-ledger)] text-3xl font-semibold leading-none text-[var(--accent)]">
          <AnimatedMoney value={total} />
        </span>
        <div className="ml-auto text-right text-xs leading-relaxed text-[var(--dim)]">
          <p>{rangeLabel}</p><p>共 {inPeriod.length} 笔</p>
        </div>
      </div>
      {/* 柱状图跟随周/月/年和气泡框选的时段：点柱子，金额显示在
          柱顶的小药丸上（不再占图上方一行），无二级页。key 带
          周期+起始日，切换时柱子重挂载、逐根长出来。 */}
      <div className="mt-3 flex min-h-0 flex-1 flex-col border-t border-[var(--border)] pt-2.5">
        <div
          key={`${period}-${range.start}`}
          data-year-bars={period === "year" ? "" : undefined} className={`mt-2 flex min-h-0 flex-1 items-end ${period === "year" ? "gap-0.5" : "gap-1.5"}`}
        >
          {bars.map((bar, i) => {
            const heightPct = barMax > 0 ? (bar.amount / barMax) * 100 : 0;
            const selected = picked?.key === bar.key;
            return (
              <button
                key={bar.key}
                type="button"
                aria-label={`${bar.detail}收入 ${fmt(bar.amount)}`}
                aria-pressed={selected}
                onClick={() => setPickedBar(bar.key)}
                className={`relative flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1 ${
                  selected ? "z-10" : ""
                }`}
              >
                {/* 柱顶金额行（每根都留同高，柱子才对齐）：选中的
                    那根是小药丸、显示精确金额，年视图下可以比柱子
                    宽居中溢出；周/月其他柱子是灰色小字（取整），
                    年视图其他柱子不标。 */}
                <span className="flex h-5 shrink-0 items-center justify-center">
                  {selected ? (
                    <span
                      aria-live="polite"
                      className="whitespace-nowrap rounded-full bg-[var(--accent-soft)] px-1.5 py-[3px] font-[family-name:var(--font-ledger)] text-[11px] font-semibold leading-none text-[var(--accent)] ring-1 ring-[rgba(29,92,77,0.18)]"
                    >
                      {fmt(bar.amount)}
                    </span>
                  ) : showBarValues && bar.amount > 0 ? (
                    <span className="max-w-full truncate text-[10px] leading-tight text-[var(--dim)]">
                      {fmt(Math.round(bar.amount))}
                    </span>
                  ) : null}
                </span>
                <span
                  className="bar-grow w-full rounded-t-md transition-[height,background-color] duration-500 ease-out"
                  style={{
                    height: `${Math.max(heightPct, bar.amount > 0 ? 4 : 1.5)}%`,
                    minHeight: bar.amount > 0 ? 6 : 3,
                    maxWidth: bars.length <= 7 ? 56 : 36,
                    animationDelay: `${i * 35}ms`,
                    backgroundColor: bar.current
                      ? "var(--accent)"
                      : selected
                        ? "rgba(29, 92, 77, 0.65)"
                        : "rgba(29, 92, 77, 0.32)",
                  }}
                />
                <span
                  data-bar-label=""
                  className={
                    bar.current
                      ? "whitespace-nowrap text-[11px] font-semibold leading-tight text-[var(--accent)]"
                      : "whitespace-nowrap text-[11px] leading-tight text-[var(--dim)]"
                  }
                >
                  {bar.label}
                </span>
              </button>
            );
          })}
        </div>
        {total <= 0 ? (
          <p className="mt-2 shrink-0 text-center text-xs text-[var(--dim)]">
            {emptyText}
          </p>
        ) : null}
      </div>
    </section>
  );
}

// 统计 tab: 支出 / 收入 toggle on top (default 支出， the expense card
// unchanged). 收入 shows two stacked cards — 工资入账 (flex 57, the
// taller of the two) over 收入统计 (flex 53; it took the one line the
// 工资卡底部说明 gave up when shortened to a single line, 2026-12-22)
// — sharing the one-screen .page-fit height.
type StatsMode = "expense" | "income";

function StatsSection({
  snapshot,
  onOpenCategoryShare,
}: {
  snapshot: Snapshot;
  onOpenCategoryShare: (range: ExpenseRange) => void;
}) {
  const [mode, setMode] = useState<StatsMode>("expense");
  const modeOptions: {
    id: StatsMode;
    label: string;
    aria: string;
    Icon: LucideIcon;
    activeClass: string;
  }[] = [
    {
      id: "expense",
      label: "支出",
      aria: "查看支出统计",
      Icon: TrendingDown,
      activeClass: "bg-[var(--clay-soft)] font-semibold text-[var(--clay)]",
    },
    {
      id: "income",
      label: "收入",
      aria: "查看收入统计",
      Icon: TrendingUp,
      activeClass: "bg-[var(--accent-soft)] font-semibold text-[var(--accent)]",
    },
  ];
  return (
    <>
      <div
        role="group"
        aria-label="统计类型"
        className="glass mb-3 grid shrink-0 grid-cols-2 rounded-full p-1"
      >
        {modeOptions.map(({ id, label, aria, Icon, activeClass }) => (
          <button
            key={id}
            type="button"
            aria-label={aria}
            aria-pressed={mode === id}
            onClick={() => setMode(id)}
            className={`flex items-center justify-center gap-1.5 rounded-full py-2 text-sm transition-all duration-300 ${
              mode === id ? activeClass : "text-[var(--dim)]"
            }`}
          >
            <Icon size={16} aria-hidden />
            {label}
          </button>
        ))}
      </div>
      {mode === "expense" ? (
        <ExpenseStatsSection
          snapshot={snapshot}
          onOpenCategoryShare={onOpenCategoryShare}
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <SalaryStatsCard snapshot={snapshot} />
          <IncomeStatsSection snapshot={snapshot} />
        </div>
      )}
    </>
  );
}

// 二级页面「分类占比」: the 分类占比条 list that used to sit under the
// treemap in the 支出统计 card, reached by tapping the treemap. It
// carries the card's current 周/月/年 period; the bottom menu stays
// and 统计 stays selected, 返回 goes back to the 统计 tab.
function CategorySharePage({
  snapshot,
  range,
  closing,
  onBack,
}: {
  snapshot: Snapshot;
  range: ExpenseRange;
  closing: boolean;
  onBack: () => void;
}) {
  const { inPeriod, total, categories } = expensePeriodData(snapshot, range);
  return (
    <SubPage
      title="分类占比"
      Icon={ChartColumn}
      iconClassName="text-[var(--clay)]"
      closing={closing}
      onBack={onBack}
      backLabel="返回统计"
    >
      <section aria-label="分类占比条" className="glass rounded-[var(--radius)] p-5">
        <h3 className="text-sm font-medium text-[var(--text)]">{range.label}</h3>
        <p className="mt-1 text-xs text-[var(--dim)]">
          共 {inPeriod.length} 笔 · 总支出{" "}
          <span className="font-[family-name:var(--font-ledger)] text-sm font-semibold text-[var(--clay)]">
            {fmt(total)}
          </span>
        </p>
        {total <= 0 ? (
          <div className="py-7 text-center">
            <ChartColumn size={26} aria-hidden className="mx-auto text-[var(--dim)]" />
            <p className="mt-2 text-sm text-[var(--dim)]">{range.emptyText}。</p>
          </div>
        ) : (
              <ul className="mt-4 space-y-3">
                {categories.map((c) => {
                  const meta = categoryMeta(c.name, "支出");
                  const Icon = meta.Icon;
                  return (
                    <li key={c.name} className="flex items-center gap-2.5">
                      <span
                        aria-hidden
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
                        style={{ backgroundColor: `${meta.color}1f`, color: meta.color }}
                      >
                        <Icon size={15} aria-hidden />
                      </span>
                      <span className="w-10 shrink-0 text-sm text-[var(--text)]">{c.name}</span>
                      <span className="h-2 flex-1 overflow-hidden rounded-full bg-[var(--surface-alt)]">
                        <span
                          className="block h-full rounded-full transition-all duration-500 ease-out"
                          style={{
                            width: `${pct(c.amount, total)}%`,
                            backgroundColor: meta.color,
                          }}
                        />
                      </span>
                      <span className="shrink-0 font-[family-name:var(--font-ledger)] text-sm font-medium text-[var(--text)]">
                        {fmt(c.amount)}
                      </span>
                      <span className="w-11 shrink-0 text-right text-xs text-[var(--dim)]">
                        {fmtPct(c.amount, total)}
                      </span>
                    </li>
                  );
                })}
              </ul>
        )}
      </section>
    </SubPage>
  );
}

// Bottom icon menu: five tabs, 记账 in the middle (user request).
// 总览 = headline figures, laid out to fit one phone screen without
// scrolling (see .page-fit-grow in theme.css); the 近月收入 /
// 分期欠款 cards open the 二级页「工资入账」/「分期明细」, as do the
// 快捷按键 card's 收入 / 分期 entries — either
// way the bottom menu stays and 总览 stays selected;
// 账户 = 三段一屏（净资产 / 一行四个资金账户 / 储蓄目标与计划
// 管理方块卡并排，.page-fit 定高、各段只涨不缩），点各块进对应
// 二级页看详细数据，净资产和资金账户带小眼睛;
// 记账 = 流水 from the database records table;
// 统计 = 支出 / 收入切换（默认支出：records 支出， 周/月/年，点树状图
// 进二级页「分类占比」看占比条；收入为两张卡：工资入账简版 + 收入
// 统计简版，工资与记账收入分开不合并，无二级页）;
// 我的沿用共享标题栏，个人信息、同步卡和两组入口随整页滚动。
// The old 分期 tab (installment repayment + 订阅 list) has no menu
// entry; its installment section now serves as the 分期明细二级页，
// and the 订阅 section stays in place so it can come back.
type TabId =
  | "overview"
  | "savings"
  | "records"
  | "installments"
  | "stats"
  | "mine";

const TABS: { id: TabId; label: string; Icon: LucideIcon }[] = [
  { id: "overview", label: "总览", Icon: LayoutDashboard },
  { id: "savings", label: "账户", Icon: Landmark },
  { id: "records", label: "记账", Icon: NotebookPen },
  { id: "stats", label: "统计", Icon: ChartColumn },
  { id: "mine", label: "我的", Icon: CircleUserRound },
];

function BottomNav({
  tab,
  onSelect,
}: {
  tab: TabId;
  onSelect: (id: TabId) => void;
}) {
  const nav=useRef<HTMLElement>(null);
  useLayoutEffect(()=>{
    const el=nav.current!;
    const size=()=>document.documentElement.style.setProperty("--tab-nav-height",Math.ceil(el.getBoundingClientRect().height)+"px");
    const observer=new ResizeObserver(size);
    size();observer.observe(el);
    return ()=>{observer.disconnect();document.documentElement.style.removeProperty("--tab-nav-height")};
  },[]);
  return (
    <nav ref={nav}
      aria-label="栏目菜单"
      className="fixed inset-x-0 bottom-0 z-20 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
    >
      <div className="glass mx-auto grid w-full max-w-md grid-cols-5 rounded-full px-2 py-1">
        {TABS.map(({ id, label, Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              aria-label={`打开${label}栏目`}
              aria-current={active ? "page" : undefined}
              onClick={() => onSelect(id)}
              className="flex flex-col items-center gap-0.5 py-2"
            >
              <span
                className={
                  active
                    ? "flex h-8 w-14 scale-105 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)] transition-all duration-300"
                    : "flex h-8 w-14 items-center justify-center rounded-full text-[var(--dim)] transition-all duration-300"
                }
              >
                <Icon size={22} strokeWidth={active ? 2.2 : 1.8} aria-hidden />
              </span>
              <span
                className={
                  active
                    ? "text-[11px] font-semibold leading-tight text-[var(--accent)] transition-colors duration-300"
                    : "text-[11px] leading-tight text-[var(--dim)] transition-colors duration-300"
                }
              >
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

export function App() {
  const {api,account,opened,switchTo,offline} = useBook();
  const queryClient = useQueryClient();
  const [syncNote, setSyncNote] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>("overview");
  // 隐藏显示各自独立：总览五项（净资产、近月收入、分期欠款、
  // 资产概览、本月收支金额）+ 账户两项（净资产、资金账户）。
  // 进入账本时按
  // 我的「隐藏显示」里设的默认状态初始化，手动点小眼睛只改当次；
  // 近月收入 / 分期欠款没有小眼睛，默认隐藏时点进对应二级页看完
  // 退出才显示（见 closeSubPage / selectTab 里的 reveal）。
  const netAssetsEye = useEyeState(
    "cai-wu-jin-du-ye:default-hide-net-assets",
    "cai-wu-jin-du-ye:hide-net-assets",
  );
  const recentIncomeEye = useEyeState(
    "cai-wu-jin-du-ye:default-hide-recent-income",
  );
  const installmentDebtEye = useEyeState(
    "cai-wu-jin-du-ye:default-hide-installment-debt",
  );
  const assetOverviewEye = useEyeState(
    "cai-wu-jin-du-ye:default-hide-asset-overview",
    "cai-wu-jin-du-ye:hide-asset-overview",
  );
  const monthCashflowEye = useEyeState(
    "cai-wu-jin-du-ye:default-hide-month-cashflow",
    "cai-wu-jin-du-ye:hide-month-cashflow",
  );
  // 账户页两项：净资产、资金账户各自的小眼睛，默认同样在
  // 「隐藏显示」的账户菜单里设。
  const accountOverviewEye = useEyeState(
    "cai-wu-jin-du-ye:default-hide-account-overview",
  );
  const accountFundsEye = useEyeState(
    "cai-wu-jin-du-ye:default-hide-account-funds",
  );
  const { hidden: netAssetsHidden, toggle: toggleNetAssetsHidden } = netAssetsEye;
  const { hidden: assetOverviewHidden, toggle: toggleAssetOverviewHidden } =
    assetOverviewEye;
  const { hidden: monthCashflowHidden, toggle: toggleMonthCashflowHidden } =
    monthCashflowEye;
  // 二级页 （分期明细 / 工资入账 / 数据管理 / 小组件预览 / 隐藏显示 /
  // 分类占比 / 账户各块详细 / 我的说明页）:
  // which one covers the current tab (including the slide-out),
  // closing only during the exit animation. The tab underneath stays
  // mounted and the bottom menu keeps it selected the whole time
  // （总览、账户、我的 or 统计）.
  const [subPage, setSubPage] = useState<
    | "installments"
    | "salary"
    | "data" | "backup" | "transfers" | "bills"
    | "widget"
    | "visibility"
    | "accounts"
    | "categoryShare"
    | MineInfoPageId
    | AccountCardId
    | null
  >(null);
  // 分类占比二级页跟随支出统计卡当前选的周/月/年，点树状图时带过来。
  const [categoryShareRange, setCategoryShareRange] = useState<ExpenseRange | null>(null);
  // 总览快捷按键「记账」：切到记账页的同时让它一打开就弹记一笔弹窗。
  const [pendingRecordSheet, setPendingRecordSheet] = useState(false);
  const [subClosing, setSubClosing] = useState(false);
  const subTimer = useRef<number | null>(null);
  const openSubPage = (
    page:
      | "installments"
      | "salary"
      | "data" | "backup" | "transfers" | "bills"
      | "widget"
      | "visibility"
      | "accounts"
      | "categoryShare"
      | MineInfoPageId
      | AccountCardId,
  ) => {
    exitArmedUntil.current = 0;
    setExitToast(false);
    if (subTimer.current !== null) window.clearTimeout(subTimer.current);
    setSubClosing(false);
    setSubPage(page);
  };
  // 近月收入 / 分期欠款默认隐藏时，点进对应二级页（工资入账 /
  // 分期明细，快捷按键收入 / 分期也一样）看完退出后，该卡金额
  // 显示，本次查看内一直显示；两卡各自独立。退出账本重新进入时
  // useEyeState 按默认重新初始化，恢复隐藏。reveal 在退出一开始
  // 就做，二级页滑出时下面的卡片已经是显示状态。
  const revealViewedCard = () => {
    if (subPage === "salary") recentIncomeEye.reveal();
    if (subPage === "installments") installmentDebtEye.reveal();
  };
  const closeSubPage = () => {
    revealViewedCard();
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setSubPage(null);
      setSubClosing(false);
      return;
    }
    setSubClosing(true);
    subTimer.current = window.setTimeout(() => {
      setSubPage(null);
      setSubClosing(false);
    }, 280);
  };
  const backActionRef = useRef<() => void>(() => undefined);
  const exitArmedUntil = useRef(0);
  const exitToastTimer = useRef<number | null>(null);
  const [exitToast, setExitToast] = useState(false);
  backActionRef.current = () => {
    if(cancelManualLogin())return;
    const topDismissal = backDismissals[backDismissals.length - 1];
    if (topDismissal) {
      exitArmedUntil.current = 0;
      setExitToast(false);
      topDismissal.dismiss();
      return;
    }
    if (subPage) {
      exitArmedUntil.current = 0;
      setExitToast(false);
      closeSubPage();
      return;
    }
    if (Date.now() <= exitArmedUntil.current) {
      exitArmedUntil.current = 0;
      if (exitToastTimer.current !== null) window.clearTimeout(exitToastTimer.current);
      setExitToast(false);
      void CapacitorApp.exitApp();
      return;
    }
    exitArmedUntil.current = Date.now() + 2000;
    setExitToast(true);
    if (exitToastTimer.current !== null) window.clearTimeout(exitToastTimer.current);
    exitToastTimer.current = window.setTimeout(() => setExitToast(false), 2000);
  };
  useEffect(() => {
    let active = true;
    let listener: PluginListenerHandle | null = null;
    void CapacitorApp.addListener("backButton", () => backActionRef.current()).then((handle) => {
      if (active) listener = handle;
      else void handle.remove();
    });
    return () => {
      active = false;
      if (listener) void listener.remove();
      if (exitToastTimer.current !== null) window.clearTimeout(exitToastTimer.current);
    };
  }, []);
  const selectTab = (id: TabId) => {
    // 在二级页里直接点底部菜单离开，也算看完退出，同样显示对应卡。
    revealViewedCard();
    if (subTimer.current !== null) window.clearTimeout(subTimer.current);
    setSubPage(null);
    setSubClosing(false);
    if(tab===id)document.getElementById("tab-content")?.scrollTo?.(0,0);
    setTab(id);
  };
  // The二级页 scrolls itself; lock the page behind it while it is up.
  useEffect(() => {
    if (!subPage) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [subPage]);

  const snapshotQuery = useQuery({
    queryKey: ["finance-snapshot"],
    queryFn: () => api.getSnapshot({}),
    networkMode:"always",
  });

  useEffect(() => {
    let handle: PluginListenerHandle | null = null;
    const refreshDay=()=>void queryClient.invalidateQueries({queryKey:["finance-snapshot"]});
    let day=todayShanghai();
    const timer=window.setInterval(()=>{if(!document.hidden&&day!==todayShanghai()){day=todayShanghai();refreshDay()}},30000);
    const resume=()=>{if(!document.hidden)refreshDay()};
    document.addEventListener("visibilitychange",resume);
    refreshDay();
    void CapacitorApp.addListener("appStateChange", ({ isActive }) => {
      if (isActive) refreshDay();
    }).then((listener) => { handle = listener; });
    return () => {window.clearInterval(timer);document.removeEventListener("visibilitychange",resume);void handle?.remove(); };
  }, [queryClient]);

  // The page reads the database live on open; this button just re-reads
  // it right away (e.g. after the sheet's periodic sync landed changes).
  const refresh = useMutation({
    mutationFn: async () => await api.refreshFromDatabase({}),
    onSuccess: (res) => {
      setSyncNote(res.message);
      void queryClient.invalidateQueries({ queryKey: ["finance-snapshot"] });
    },
    onError: () => setSyncNote("刷新没成功，稍后再点一次试试"),
  });

  // Keep the same recovery screen until the existing account query settles.
  useEffect(()=>{
    if(opened && !snapshotQuery.isPending)opened(snapshotQuery.isSuccess);
  },[opened,snapshotQuery.isPending,snapshotQuery.isSuccess]);
  if(opened)return null;

  const data = snapshotQuery.data;
  const snapshot = data?.snapshot ?? null;
  const ov: OverviewInfo = snapshot
    ? overviewInfo(snapshot)
    : {
        totalSavings: null,
        savingsAsOfMonth: null,
        installmentDebt: null,
        netAssets: null,
        installmentAsOfMonth: null,
      };
  const income: LatestIncomeInfo = snapshot
    ? latestIncomeInfo(snapshot)
    : { amount: 0, month: null };
  const monthCashflow: MonthlyCashflowInfo = snapshot
    ? monthlyCashflowInfo(snapshot)
    : { income: 0, expense: 0 };

  return (
    <div className="fixed inset-0">
      {account&&data&&<MigrationPrompt review={()=>openSubPage("data")}/>}
      {exitToast ? (
        <div className="fixed bottom-[calc(6rem+env(safe-area-inset-bottom))] left-1/2 z-[100] -translate-x-1/2 rounded-full bg-[var(--text)] px-4 py-2 text-sm text-white shadow-lg" role="status">
          再滑一次退出
        </div>
      ) : null}
      <header className="fixed inset-x-0 top-[env(safe-area-inset-top)] z-10 h-14 px-4 pt-2">
        <div className="glass mx-auto flex h-full max-w-2xl items-center rounded-2xl px-4">
          <h1 className="font-[family-name:var(--font-ledger)] text-lg font-semibold text-[var(--text)]">
            {TABS.find((item) => item.id === tab)?.label}
          </h1>
          {account&&tab!=="mine"&&<button className="ml-auto max-w-[65%] truncate text-xs text-[var(--accent)]" onClick={()=>openSubPage("data")}>{account.session.email} · 同步中心</button>}
        </div>
      </header>
      <main className="mx-auto w-full max-w-2xl px-4 pt-[calc(5rem+env(safe-area-inset-top))]">
        {snapshotQuery.isPending ? (
          <p className="py-16 text-center text-sm text-[var(--dim)]">正在打开账本…</p>
        ) : snapshotQuery.isError ? (
          <div className="py-16 text-center">
            <p className="text-sm text-[var(--text)]">这次没读到数据，网络可能不稳。</p>
            <button
              type="button"
              aria-label="重试读取"
              onClick={() => void snapshotQuery.refetch()}
              className="mt-4 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm text-[var(--text)]"
            >
              重试
            </button>
          </div>
        ) : !snapshot ? (
          <div className="py-16 text-center">
            <p className="font-[family-name:var(--font-ledger)] text-xl text-[var(--text)]">还没读到数据库数据</p>
            <p className="mx-auto mt-3 max-w-xs text-sm leading-relaxed text-[var(--dim)]">
              {data?.syncError
                ? `数据库暂时连不上（${data.syncError}）。`
                : ""}
              点一下刷新，就会去读数据库，把应急金、分期、月月攒和资产都画成进度给你看。
            </p>
            <button
              type="button"
              aria-label="立即从数据库刷新"
              disabled={refresh.isPending}
              onClick={() => refresh.mutate()}
              className="mt-5 rounded-full bg-[var(--accent)] px-5 py-2.5 text-sm font-medium text-white disabled:opacity-50"
            >
              {refresh.isPending ? "刷新中…" : "立即刷新"}
            </button>
            {syncNote ? (
              <p className="mt-3 text-xs text-[var(--dim)]" role="status">
                {syncNote}
              </p>
            ) : null}
          </div>
        ) : (
          <>
            <div key={tab} id="tab-content" className="ownly-tab-scroll" inert={!!subPage}>
            <div className="tab-enter space-y-4">
              {tab === "overview" ? (
                <div className="page-fit-grow flex flex-col gap-2">
                  {/* 净资产（总资产 − 总负债）单独一整行在最上面，左对齐；
                      下面最近收入和分期欠款并排各占一半。高度够时一屏放下：
                      各卡 flex 按比例分剩余高度，内容垂直居中。 */}
                  <div
                    style={{ flexGrow: 1.3 }}
                    className="glass card-press flex shrink-0 flex-col justify-center rounded-[var(--radius)] px-4 py-2.5 text-left"
                  >
                    {/* 标题和资产概览 / 本月收支同一套格式（账本字体
                        15px 半粗、深色、无图标），小眼睛紧挨标题右边；
                        标题行高仍由小眼睛按钮撑着，卡片大小不变。 */}
                    <h2 className="flex items-center gap-1 font-[family-name:var(--font-ledger)] text-[15px] font-semibold leading-tight text-[var(--text)]">
                      净资产
                      <EyeToggleButton
                        hidden={netAssetsHidden}
                        onToggle={toggleNetAssetsHidden}
                        hideLabel="隐藏净资产金额"
                        showLabel="显示净资产金额"
                      />
                    </h2>
                    <div
                      className={`mt-0.5 font-[family-name:var(--font-ledger)] text-[32px] font-semibold leading-tight ${
                        netAssetsHidden
                          ? "text-[var(--dim)]"
                          : ov.netAssets !== null && ov.netAssets < 0
                            ? "text-[var(--clay)]"
                            : "text-[var(--accent)]"
                      }`}
                    >
                      {netAssetsHidden ? (
                        "****"
                      ) : ov.netAssets !== null ? (
                        <AnimatedMoney value={ov.netAssets} />
                      ) : (
                        "—"
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--dim)]">
                      {ov.savingsAsOfMonth
                        ? `截至 ${ov.savingsAsOfMonth} 月底`
                        : "总资产随记账实时更新"}
                    </div>
                  </div>
                  <div
                    style={{ flexGrow: 1 }}
                    className="grid shrink-0 grid-cols-2 gap-2.5"
                  >
                    <button
                      type="button"
                      aria-label="近月收入，查看工资入账"
                      onClick={() => openSubPage("salary")}
                      className="glass card-press flex w-full flex-col items-center justify-center rounded-[var(--radius)] px-3 py-2 text-center"
                    >
                      <div className="flex items-center justify-center gap-1 text-[11px] text-[var(--dim)]">
                        <TrendingUp size={13} aria-hidden />
                        近月收入
                        <ChevronRight size={12} aria-hidden />
                      </div>
                      <div
                        className={`mt-0.5 font-[family-name:var(--font-ledger)] text-lg font-semibold leading-tight ${
                          recentIncomeEye.hidden
                            ? "text-[var(--dim)]"
                            : "text-[var(--text)]"
                        }`}
                      >
                        {recentIncomeEye.hidden ? (
                          "****"
                        ) : (
                          <AnimatedMoney value={income.amount} />
                        )}
                      </div>
                      {income.month ? (
                        <div className="mt-0.5 text-[10px] text-[var(--dim)]">
                          {income.month.slice(0, 4)}年{Number(income.month.slice(5, 7))}月实发
                        </div>
                      ) : null}
                    </button>
                    <button
                      type="button"
                      aria-label="分期欠款，查看分期明细"
                      onClick={() => openSubPage("installments")}
                      className="glass card-press flex w-full flex-col items-center justify-center rounded-[var(--radius)] px-3 py-2 text-center"
                    >
                      <div className="flex items-center justify-center gap-1 text-[11px] text-[var(--dim)]">
                        <CreditCard size={13} aria-hidden />
                        分期欠款
                        <ChevronRight size={12} aria-hidden />
                      </div>
                      <div
                        className={`mt-0.5 font-[family-name:var(--font-ledger)] text-lg font-semibold leading-tight ${
                          installmentDebtEye.hidden
                            ? "text-[var(--dim)]"
                            : "text-[var(--clay)]"
                        }`}
                      >
                        {installmentDebtEye.hidden ? (
                          "****"
                        ) : ov.installmentDebt !== null ? (
                          <AnimatedMoney value={ov.installmentDebt} />
                        ) : (
                          "—"
                        )}
                      </div>
                      {ov.installmentDebt === 0 ? (
                        <div className="mt-0.5 text-[10px] text-[var(--dim)]">已经还清啦</div>
                      ) : ov.installmentAsOfMonth ? (
                        <div className="mt-0.5 text-[10px] text-[var(--dim)]">
                          截止 {ov.installmentAsOfMonth} 月底
                        </div>
                      ) : null}
                    </button>
                  </div>
                  {/* 快捷按键：四个入口一排等宽，图标和底部菜单同一套。
                      记账跳记账页并直接弹记一笔；收入/分期打开对应二级页；
                      我的切到我的页。 */}
                  <section
                    aria-label="快捷按键"
                    style={{ flexGrow: 0.85 }}
                    className="glass flex shrink-0 flex-col justify-center rounded-[var(--radius)] px-2 py-1"
                  >
                    <div className="grid grid-cols-4">
                      {(
                        [
                          {
                            label: "记账",
                            Icon: NotebookPen,
                            color: "#1d5c4d",
                            ariaLabel: "快捷记账，打开记一笔",
                            onClick: () => {
                              setPendingRecordSheet(true);
                              selectTab("records");
                            },
                          },
                          {
                            label: "收入",
                            Icon: TrendingUp,
                            color: "#d97706",
                            ariaLabel: "快捷收入，查看工资入账",
                            onClick: () => openSubPage("salary"),
                          },
                          {
                            label: "分期",
                            Icon: CreditCard,
                            color: "#c0563f",
                            ariaLabel: "快捷分期，查看分期明细",
                            onClick: () => openSubPage("installments"),
                          },
                          {
                            label: "自动",
                            Icon: Repeat2,
                            color: "#1d5c4d",
                            ariaLabel: "快捷自动，打开自动账单",
                            onClick: () => openSubPage("bills"),
                          },
                        ] as const
                      ).map(({ label, Icon, color, ariaLabel, onClick }) => (
                        <button
                          key={label}
                          type="button"
                          aria-label={ariaLabel}
                          onClick={onClick}
                          className="flex flex-col items-center gap-1 py-1"
                        >
                          <span
                            aria-hidden
                            className="flex h-9 w-9 items-center justify-center rounded-full"
                            style={{ backgroundColor: `${color}1f`, color }}
                          >
                            <Icon size={20} strokeWidth={1.9} aria-hidden />
                          </span>
                          <span className="text-xs leading-tight text-[var(--text)]">
                            {label}
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                  {/* 资产概览：总资产 / 总负债 / 净资产三列等宽并排，
                      净资产 = 总资产 − 总负债，负数带负号如实显示。
                      金额字号随屏宽缩放，窄屏三列也不溢出。 */}
                  <section
                    aria-label="资产概览"
                    style={{ flexGrow: 1.25 }}
                    className="glass flex shrink-0 flex-col justify-center rounded-[var(--radius)] px-3 py-2"
                  >
                    <h2 className="flex items-center gap-1 px-1 font-[family-name:var(--font-ledger)] text-[15px] font-semibold leading-tight text-[var(--text)]">
                      资产概览
                      <EyeToggleButton
                        hidden={assetOverviewHidden}
                        onToggle={toggleAssetOverviewHidden}
                        hideLabel="隐藏资产概览金额"
                        showLabel="显示资产概览金额"
                      />
                    </h2>
                    <div className="mt-2 grid grid-cols-3 divide-x divide-[var(--border)]">
                      {(
                        [
                          {
                            label: "总资产",
                            Icon: Wallet,
                            color: "#1d5c4d",
                            value: ov.totalSavings,
                          },
                          {
                            label: "总负债",
                            Icon: CreditCard,
                            color: "#c0563f",
                            value: ov.installmentDebt,
                          },
                          {
                            label: "净资产",
                            Icon: Scale,
                            color:
                              ov.netAssets !== null && ov.netAssets < 0
                                ? "#c0563f"
                                : "#3e7cb1",
                            value: ov.netAssets,
                          },
                        ] as const
                      ).map(({ label, Icon, color, value }) => (
                        <div
                          key={label}
                          className="flex min-w-0 flex-col items-center gap-0.5 px-1 text-center"
                        >
                          <span
                            aria-hidden
                            className="flex h-6 w-6 items-center justify-center rounded-full"
                            style={{ backgroundColor: `${color}1f`, color }}
                          >
                            <Icon size={14} strokeWidth={1.9} aria-hidden />
                          </span>
                          <span className="text-[11px] leading-tight text-[var(--dim)]">
                            {label}
                          </span>
                          <span
                            className="whitespace-nowrap font-[family-name:var(--font-ledger)] font-semibold leading-tight"
                            style={{
                              color: assetOverviewHidden ? "var(--dim)" : color,
                              fontSize: "clamp(12px, 3.9vw, 17px)",
                            }}
                          >
                            {assetOverviewHidden ? (
                              "****"
                            ) : value !== null ? (
                              <AnimatedMoney value={value} />
                            ) : (
                              "—"
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                  {/* 本月收支：记账当月收入 / 支出两列等宽，样式和资产概览
                      一致（小图标 + 标签 + 滚动金额）。没有记账显示 ¥0.00。
                      标题右边小眼睛隐藏两列金额（****）；隐藏时双色条
                      下方的百分比变成 **%，分界动画停到正中间 50/50，
                      恢复显示时数字和分界一起动画过渡回真实占比。 */}
                  <section
                    aria-label="本月收支"
                    style={{ flexGrow: 1.45 }}
                    className="glass flex shrink-0 flex-col justify-center rounded-[var(--radius)] px-3 py-2"
                  >
                    <h2 className="flex items-center gap-1 px-1 font-[family-name:var(--font-ledger)] text-[15px] font-semibold leading-tight text-[var(--text)]">
                      本月收支
                      <EyeToggleButton
                        hidden={monthCashflowHidden}
                        onToggle={toggleMonthCashflowHidden}
                        hideLabel="隐藏本月收支金额"
                        showLabel="显示本月收支金额"
                      />
                    </h2>
                    <div className="mt-2 grid grid-cols-2 divide-x divide-[var(--border)]">
                      {(
                        [
                          {
                            label: "本月收入",
                            Icon: TrendingUp,
                            color: "#1d5c4d",
                            value: monthCashflow.income,
                          },
                          {
                            label: "本月支出",
                            Icon: TrendingDown,
                            color: "#c0563f",
                            value: monthCashflow.expense,
                          },
                        ] as const
                      ).map(({ label, Icon, color, value }) => (
                        <div
                          key={label}
                          className="flex min-w-0 flex-col items-center gap-0.5 px-1 text-center"
                        >
                          <span
                            aria-hidden
                            className="flex h-6 w-6 items-center justify-center rounded-full"
                            style={{ backgroundColor: `${color}1f`, color }}
                          >
                            <Icon size={14} strokeWidth={1.9} aria-hidden />
                          </span>
                          <span className="text-[11px] leading-tight text-[var(--dim)]">
                            {label}
                          </span>
                          <span
                            className="whitespace-nowrap font-[family-name:var(--font-ledger)] font-semibold leading-tight"
                            style={{
                              color: monthCashflowHidden
                                ? "var(--dim)"
                                : color,
                              fontSize: "clamp(12px, 3.9vw, 17px)",
                            }}
                          >
                            {monthCashflowHidden ? (
                              "****"
                            ) : value === 0 ? (
                              "¥0.00"
                            ) : (
                              <AnimatedMoney value={value} />
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                    {/* 双色占比条：整条 = 收入 + 支出，左边绿色是收入
                        占比，右边红色是支出占比，不显示结余。隐藏时
                        百分比变成 **%、分界停在正中间（见 CashflowRatioBar）。 */}
                    <div className="mt-2.5 px-1">
                      <CashflowRatioBar
                        income={monthCashflow.income}
                        expense={monthCashflow.expense}
                        hidden={monthCashflowHidden}
                      />
                    </div>
                  </section>
                </div>
              ) : null}
              {tab === "savings" ? (
                <AccountSummarySection
                  snapshot={snapshot}
                  overviewEye={accountOverviewEye}
                  fundsEye={accountFundsEye}
                  onOpen={(page) => openSubPage(page)}
                  onManageAccounts={() => openSubPage("accounts")}
                />
              ) : null}
              {tab === "records" ? (
                <RecordsSection
                  snapshot={snapshot}
                  autoOpenRecord={pendingRecordSheet}
                  onAutoOpenRecord={() => setPendingRecordSheet(false)}
                />
              ) : null}
              {tab === "installments" ? (
                <>
                  <InstallmentsSection snapshot={snapshot} />
                  <SubscriptionsSection snapshot={snapshot} />
                </>
              ) : null}
              {tab === "stats" ? (
                <div className="page-fit flex flex-col">
                  <StatsSection
                    snapshot={snapshot}
                    onOpenCategoryShare={(range) => {
                      setCategoryShareRange(range);
                      openSubPage("categoryShare");
                    }}
                  />
                </div>
              ) : null}
              {tab === "mine" ? (
                <div className="flex flex-col gap-2.5" data-mine>
                  <section className="glass rounded-[var(--radius)] px-4 py-2.5" aria-label="账本概况">
                    <button type="button" aria-label={account?"个人与设置，管理账户、偏好与数据，"+(offline?"离线模式":"云端同步"):"登录或注册"}
                      onClick={()=>account?openSubPage("profile"):switchTo()} className="flex w-full items-center gap-3 pb-2.5 text-left">
                      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]"><UserRound size={22} strokeWidth={1.7}/></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-[family-name:var(--font-ledger)] text-[15px] font-semibold leading-tight text-[var(--text)]">{account?.session.email??"登录或注册"}</span>
                        <span className="mt-1 flex items-center gap-1.5 text-xs text-[var(--dim)]">
                          {account?<><i aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{backgroundColor:offline?"#92999b":"#269263"}}/>{offline?"离线模式":"云端同步"}</>:"未登录 · 仅本地使用"}
                        </span>
                      </span>
                      <ChevronRight size={17} className="shrink-0 text-[var(--dim)]"/>
                    </button>
                    <dl className="grid grid-cols-3 border-t border-[var(--border)] pt-2 text-center">
                      {[["记账天数",new Set((snapshot.records??[]).map(row=>row.date).filter(Boolean)).size],
                        ["资金账户",activeAccounts(snapshot).length],["记账流水",snapshot.records?.length??0]].map(([name,count])=>
                        <div key={name} className="flex flex-col-reverse"><dt className="text-xs text-[var(--dim)]">{name}</dt><dd className="font-[family-name:var(--font-ledger)] text-[22px] font-semibold leading-tight tabular-nums">{count}</dd></div>)}
                    </dl>
                  </section>
                  <SyncCard sync={()=>openSubPage("data")} backup={()=>openSubPage("backup")} refresh={()=>refresh.mutate()} refreshing={refresh.isPending}/>
                  <MineGroupCard label="账户与偏好">
                    <MineEntryRow
                      Icon={Wallet}
                      iconClassName="bg-[var(--accent-soft)] text-[var(--accent)]"
                      title="账户管理"
                      description="管理资金账户、卡片与余额"
                      ariaLabel="账户管理，管理资金账户和默认账户"
                      onClick={() => openSubPage("accounts")}
                    />
                    <MineEntryRow
                      Icon={LayoutGrid}
                      iconClassName="bg-[var(--amber-soft)] text-[var(--amber)]"
                      title="分类管理"
                      description="自定义收支分类与图标"
                      ariaLabel="分类管理，查看收支分类"
                      onClick={() => openSubPage("categories")}
                    />
                    <MineEntryRow
                      Icon={Eye}
                      iconClassName="bg-purple-100 text-purple-900"
                      title="隐藏显示"
                      description="管理金额显示、卡片可见性"
                      ariaLabel="隐藏显示，管理各卡片金额默认状态"
                      onClick={() => openSubPage("visibility")}
                    />
                    <MineEntryRow Icon={Repeat2} title="自动账单" description="周期扣款、订阅分期与自动转账"
                      iconClassName="bg-[var(--accent-soft)] text-[var(--accent)]" ariaLabel="自动账单" onClick={()=>openSubPage("bills")}/>
                    <MineEntryRow Icon={ArrowRightLeft} title="导入导出" description="交易账单、Excel 与 CSV 流水"
                      iconClassName="bg-[var(--accent-soft)] text-[var(--accent)]" ariaLabel="导入导出" onClick={()=>openSubPage("transfers")}/>
                    <MineEntryRow
                      Icon={Layers}
                      iconClassName="bg-[rgba(62,124,177,0.12)] text-[#3e7cb1]"
                      title="小组件预览"
                      description="查看桌面小组件样式与效果"
                      ariaLabel="小组件预览，查看桌面小组件样子"
                      onClick={() => openSubPage("widget")}
                    />
                  </MineGroupCard>
                  <MineGroupCard label="提醒与关于">
                    <MineEntryRow
                      Icon={Bell}
                      iconClassName="bg-rose-100 text-rose-700"
                      title="提醒设置"
                      description="记账提醒、账单到期等通知"
                      ariaLabel="提醒设置，查看提醒说明"
                      onClick={() => openSubPage("reminders")}
                    />
                    <MineEntryRow
                      Icon={Info}
                      iconClassName="bg-[var(--accent-soft)] text-[var(--accent)]"
                      title="关于 Ownly"
                      description="版本信息与检查更新"
                      ariaLabel="关于 Ownly，查看版本信息"
                      onClick={() => openSubPage("about")}
                    />
                  </MineGroupCard>

                </div>
              ) : null}
            </div>
            </div>
            {subPage === "installments" ? (
              <InstallmentDetailPage
                snapshot={snapshot}
                closing={subClosing}
                onBack={closeSubPage}
                backLabel={tab === "savings" ? "返回账户" : "返回总览"}
              />
            ) : null}
            {subPage === "salary" ? (
              <SalaryDetailPage
                snapshot={snapshot}
                closing={subClosing}
                onBack={closeSubPage}
              />
            ) : null}
            {subPage === "data" || subPage === "backup" ? (
              <DataManagePage backup={subPage==="backup"}
                fetchedAt={data?.fetchedAt ?? null}
                source={data?.source ?? null}
                syncNote={syncNote}
                refreshing={refresh.isPending}
                onRefresh={() => refresh.mutate()}
                closing={subClosing}
                onBack={closeSubPage}
              />
            ) : null}
            {subPage==="bills"&&data&&<SubPage title="自动账单" Icon={Repeat2} iconClassName="text-[var(--accent)]" closing={subClosing} onBack={closeSubPage} backLabel={tab==="mine"?"返回我的":"返回总览"}>
              <BillsPage snapshot={snapshot} bills={data.bills} error={data.billError}/>
            </SubPage>}
            {subPage==="transfers"&&<SubPage title="导入导出" Icon={ArrowRightLeft} iconClassName="text-[var(--accent)]" closing={subClosing} onBack={closeSubPage} backLabel="返回我的">
              <Transfers snapshot={snapshot} expense={EXPENSE_CATEGORIES.map(x=>x.name)} income={INCOME_CATEGORIES.map(x=>x.name)}/>
            </SubPage>}
            {subPage === "widget" ? (
              <WidgetPreviewPage
                fetchedAt={data?.fetchedAt ?? null}
                closing={subClosing}
                onBack={closeSubPage}
              />
            ) : null}
            {subPage === "categoryShare" && categoryShareRange ? (
              <CategorySharePage
                snapshot={snapshot}
                range={categoryShareRange}
                closing={subClosing}
                onBack={closeSubPage}
              />
            ) : null}
            {subPage === "visibility" ? (
              <VisibilitySettingsPage snapshot={snapshot}
                netAssets={netAssetsEye}
                recentIncome={recentIncomeEye}
                installmentDebt={installmentDebtEye}
                assetOverview={assetOverviewEye}
                monthCashflow={monthCashflowEye}
                accountOverview={accountOverviewEye}
                accountFunds={accountFundsEye}
                closing={subClosing}
                onBack={closeSubPage}
              />
            ) : null}
            {subPage === "assetTrend" ||
            subPage === "savingsGoals" ||
            subPage === "plans" ? (
              <AccountDetailPage
                snapshot={snapshot}
                page={subPage}
                closing={subClosing}
                onBack={closeSubPage}
                onManageAccounts={() => openSubPage("accounts")}
              />
            ) : null}
            {subPage === "accounts" ? (
              <AccountManagePage
                snapshot={snapshot}
                closing={subClosing}
                onBack={closeSubPage}
              />
            ) : null}
            {subPage === "profile" ||
            subPage === "categories" ||
            subPage === "reminders" ||
            subPage === "about" ? (
              <MineInfoPage
                page={subPage}
                snapshot={snapshot}
                closing={subClosing}
                onBack={closeSubPage}
              />
            ) : null}
            <BottomNav tab={tab} onSelect={selectTab} />
          </>
        )}
      </main>
    </div>
  );
}
