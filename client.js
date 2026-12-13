window.__ModuleLoader__.load({
  id: '@local/dsh-ghost-download',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useState } = React;

    /**
     * FROZEN (2026-11-19): the conversation card and the composer strip are built
     * but their browser rendering was never verified (the GUI needs an
     * authenticated URL this session could not open). The card also REPLACES the
     * generic `ghost_download` tool row, so a wrong prop assumption would break
     * every download row — too much release risk for an unverified surface.
     *
     * Flip to `true` to re-enable; the implementation and its host routes are
     * intact. See PLAN-DOWNLOAD-UI.md for the open question.
     */
    const DOWNLOAD_UI_ENABLED = false;

    /** One id for the better-sidebar descriptor, the native kind and the slot key. */
    const TAB_ID = 'ghost-downloads';
    /**
     * Poll cadence. The host caches this route for 3 s (`SNAPSHOT_TTL_MS` in
     * index.js) and every cache miss spawns `ghd tasks`, so the period must stay
     * comfortably ABOVE that TTL — otherwise each tick shells out.
     */
    const POLL_MS = 5000;
    const TAB_ORDER = 30;
    /** Completed downloads are history, not the queue: show the newest few. */
    const COMPLETED_LIMIT = 5;

    /**
     * The locale/*.json files carry only the plugin-page title and description,
     * so the pane's own strings live here. Moving them to ctx.locale would need
     * the locale client package declared and its dictionary shape pinned first —
     * deliberately not part of this pass, so the strings stay Chinese for now.
     */
    const STR = {
      tabTitle: 'Ghost 下载队列',
      tabDescription: '查看下载进度与状态',
      running: '下载中',
      failed: '失败',
      other: '其他',
      completed: '已完成',
      loading: '读取中…',
      empty: '暂无下载任务',
      idle: '队列空闲',
      moreCompleted: (count) => '另有 ' + count + ' 个更早的已完成任务',
      unreachable: 'Ghost 未响应',
      crashed: '下载队列面板渲染失败。',
      retry: '重试',
    };

    const theme = {
      text: 'var(--dsw-alias-label-primary)',
      dim: 'var(--dsw-alias-label-secondary)',
      border: 'var(--dsw-alias-border-l1)',
      brand: 'var(--dsw-alias-brand-primary)',
      error: 'var(--dsw-alias-state-error-primary)',
      success: 'var(--dsw-alias-state-success-primary)',
      track: 'var(--dsw-alias-bg-layer-2)',
    };

    /**
     * Every cordis registration hands back either a function or a disposable
     * object depending on the API it came from; normalise so one cleanup path
     * covers both.
     */
    function toDisposer(value) {
      if (typeof value === 'function') return value;
      if (value !== null && typeof value === 'object' && typeof value.dispose === 'function') {
        return () => value.dispose();
      }
      return () => {};
    }

    function messageOf(error) {
      if (error !== null && typeof error === 'object' && typeof error.message === 'string') return error.message;
      return String(error);
    }

    /** The host may hand us a malformed list; a non-object row would throw on `task.status`. */
    function isTaskRow(value) {
      return value !== null && typeof value === 'object';
    }

    /**
     * Whether this document is on screen. A hidden window keeps a React tree
     * mounted, so without this the interval keeps spawning `ghd` in the tray.
     */
    function useDocumentVisible() {
      const [visible, setVisible] = useState(
        () => !(typeof document !== 'undefined' && document.hidden),
      );
      useEffect(() => {
        if (typeof document === 'undefined') return undefined;
        const update = () => setVisible(!document.hidden);
        document.addEventListener('visibilitychange', update);
        return () => document.removeEventListener('visibilitychange', update);
      }, []);
      return visible;
    }

    /**
     * Poll the host's queue snapshot.
     *
     * `tasks === null` means "never loaded" (first paint); `error` keeps the last
     * snapshot on screen instead of blanking the pane, because a closed Ghost and
     * an empty queue are different things.
     */
    function useTasks(enabled) {
      const [state, setState] = useState({ tasks: null, error: null });
      useEffect(() => {
        if (!enabled) return undefined;
        let alive = true;
        let flying = false;
        const load = async () => {
          // A slow `ghd` must not stack requests/child processes behind the timer.
          if (flying) return;
          flying = true;
          try {
            const response = await fetch('/plugin/ghost-download/tasks', { credentials: 'same-origin' });
            if (!response.ok) {
              // The pane names the failure, so a rejected request has to say WHY it
              // was rejected; a bare status leaves the user (and us) guessing.
              let detail = '';
              try { detail = (await response.text()).slice(0, 180); } catch {}
              throw new Error('HTTP ' + response.status + (detail === '' ? '' : ': ' + detail));
            }
            const data = await response.json();
            if (!alive) return;
            if (data !== null && typeof data === 'object' && data.ok === false) {
              // The host reports a failed `ghd` call as 200 + { ok: false, error }.
              setState((previous) => ({ tasks: previous.tasks, error: data.error || STR.unreachable }));
            } else {
              const tasks = data !== null && typeof data === 'object' && Array.isArray(data.tasks)
                ? data.tasks.filter(isTaskRow)
                : [];
              setState({ tasks, error: null });
            }
          } catch (error) {
            if (alive) setState((previous) => ({ tasks: previous.tasks, error: messageOf(error) }));
          } finally {
            flying = false;
          }
        };
        load();
        const timer = setInterval(load, POLL_MS);
        return () => {
          alive = false;
          clearInterval(timer);
        };
      }, [enabled]);
      return state;
    }

    function DownloadIcon(props) {
      return h('svg', {
        width: props.size || 18,
        height: props.size || 18,
        viewBox: '0 0 24 24',
        fill: 'none',
        'aria-hidden': true,
        style: { display: 'block' },
      }, [
        h('path', { key: 'a', d: 'M12 4v9', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' }),
        h('path', { key: 'b', d: 'M8 10.5l4 4 4-4', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        h('path', { key: 'c', d: 'M5 19h14', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' }),
      ]);
    }

    function TaskRow(props) {
      const task = props.task;
      const progress = typeof task.progress === 'number' && Number.isFinite(task.progress)
        ? Math.max(0, Math.min(100, task.progress))
        : 0;
      const name = task.name || task.id || '—';
      return h('div', {
        role: 'listitem',
        // The first row needs no rule: the group heading already separates it.
        style: { padding: '7px 0', borderTop: props.first ? 'none' : '1px solid ' + theme.border },
      }, [
        h('div', { key: 'head', style: { display: 'flex', alignItems: 'baseline', gap: 8 } }, [
          h('span', {
            key: 'name',
            title: name, // the tail is ellipsised, so a tooltip carries the whole name
            'aria-label': name,
            tabIndex: 0, // keyboard users can focus the row to read the full name
            style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
          }, name),
          h('span', { key: 'pct', style: { flexShrink: 0, color: theme.dim, fontVariantNumeric: 'tabular-nums' } }, progress + '%'),
        ]),
        h('div', {
          key: 'track',
          role: 'progressbar',
          'aria-label': name,
          'aria-valuemin': 0,
          'aria-valuemax': 100,
          'aria-valuenow': progress,
          style: { height: 3, marginTop: 5, borderRadius: 2, background: theme.track },
        }, [
          h('div', {
            key: 'fill',
            style: { width: progress + '%', height: '100%', borderRadius: 2, background: props.color },
          }),
        ]),
      ]);
    }

    /**
     * Status buckets. Unknown statuses fall into "other" instead of vanishing:
     * the host passes the CLI's status through untouched, so a `paused` task (or
     * one a future ghd invents) must still be visible.
     */
    const KIND_BY_STATUS = {
      running: 'running',
      waiting: 'running',
      downloading: 'running',
      failed: 'failed',
      error: 'failed',
      completed: 'completed',
      complete: 'completed',
      done: 'completed',
    };

    function groupTasks(tasks) {
      const groups = { running: [], failed: [], completed: [], other: [] };
      for (const task of tasks) {
        const status = String(task.status || '').toLowerCase();
        groups[KIND_BY_STATUS[status] || 'other'].push(task);
      }
      return groups;
    }

    function summaryText(groups) {
      let text = '运行 ' + groups.running.length + ' · 完成 ' + groups.completed.length;
      if (groups.failed.length > 0) text += ' · 失败 ' + groups.failed.length;
      if (groups.other.length > 0) text += ' · 其他 ' + groups.other.length;
      return text;
    }

    /** A task id is the stable key; fall back to the position, never to undefined. */
    function taskKey(task, index) {
      return task.id ? String(task.id) : 'anonymous:' + index;
    }

    function QueuePane(props) {
      const visible = !props || props.visible !== false;
      const documentVisible = useDocumentVisible();
      const { tasks, error } = useTasks(visible && documentVisible);

      const groups = groupTasks(Array.isArray(tasks) ? tasks : []);
      const total = Array.isArray(tasks) ? tasks.length : 0;
      const loading = tasks === null && error === null;

      const group = (key, title, items, color, limit) => {
        if (items.length === 0) return null;
        const shown = limit === undefined ? items : items.slice(0, limit);
        return h('div', {
          key,
          role: 'group',
          'aria-label': title + ' ' + items.length,
          style: { marginTop: 14 },
        }, [
          h('div', { key: 'head', style: { fontSize: 11, color: theme.dim, marginBottom: 2 } }, title + ' ' + items.length),
          h('div', { key: 'list', role: 'list' },
            shown.map((task, index) => h(TaskRow, {
              key: taskKey(task, index),
              task,
              color,
              first: index === 0,
            }))),
          limit !== undefined && items.length > limit
            ? h('div', { key: 'more', style: { fontSize: 11, color: theme.dim } }, STR.moreCompleted(items.length - limit))
            : null,
        ]);
      };

      const children = [
        h('div', {
          key: 'stats',
          // The list refresh is silent otherwise: announce the change instead.
          'aria-live': 'polite',
          style: { fontSize: 12, color: theme.dim },
        }, summaryText(groups)),
      ];

      if (error !== null) {
        children.push(h('div', {
          key: 'error',
          role: 'alert',
          style: {
            marginTop: 10,
            padding: '6px 8px',
            borderRadius: 6,
            fontSize: 12,
            color: theme.error,
            background: theme.track,
          },
        }, STR.unreachable + '：' + error));
      }

      if (loading) {
        children.push(h('div', { key: 'loading', style: { marginTop: 18, color: theme.dim } }, STR.loading));
      } else if (total === 0) {
        if (error === null) children.push(h('div', { key: 'empty', style: { marginTop: 18, color: theme.dim } }, STR.empty));
      } else {
        children.push(group('running', STR.running, groups.running, theme.brand));
        children.push(group('failed', STR.failed, groups.failed, theme.error));
        children.push(group('other', STR.other, groups.other, theme.dim));
        children.push(group('completed', STR.completed, groups.completed, theme.success, COMPLETED_LIMIT));
        if (groups.running.length === 0 && groups.failed.length === 0 && groups.other.length === 0) {
          children.push(h('div', { key: 'idle', style: { marginTop: 18, color: theme.dim } }, STR.idle));
        }
      }

      return h('div', {
        'aria-busy': loading,
        style: {
          height: '100%',
          overflowY: 'auto',
          padding: '14px 16px',
          fontSize: 13,
          lineHeight: 1.5,
          color: theme.text,
        },
      }, children.filter(Boolean));
    }

    /**
     * The host renders this component straight into its own tree, so a throw in
     * QueuePane would take down whatever boundary (if any) sits above it — or
     * none at all on the native channel. Own the failure here.
     */
    class PaneBoundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = { failed: false };
        this.reset = () => this.setState({ failed: false });
      }

      static getDerivedStateFromError() {
        return { failed: true };
      }

      componentDidCatch(error, info) {
        console.error('[ghost-download] pane render failed:', error, info && info.componentStack);
      }

      render() {
        if (!this.state.failed) return this.props.children;
        return h('div', { role: 'alert', style: { padding: '14px 16px', fontSize: 13, color: theme.text } }, [
          h('div', { key: 'text' }, STR.crashed),
          h('button', {
            key: 'retry',
            type: 'button',
            onClick: this.reset,
            style: {
              marginTop: 8,
              font: 'inherit',
              fontSize: 12,
              color: theme.brand,
              background: 'transparent',
              border: '1px solid ' + theme.border,
              borderRadius: 6,
              padding: '2px 10px',
              cursor: 'pointer',
            },
          }, STR.retry),
        ]);
      }
    }

    // ── shared download state ───────────────────────────────────────────────
    // The composer strip and the conversation card show the same queue, so they
    // share ONE poller. Polling from each component would spawn `ghd tasks` twice
    // as often for the same data.
    const TERMINAL_STATUS = new Set(['completed', 'failed', 'removed', 'error']);
    const isActiveTask = (task) => !TERMINAL_STATUS.has(String(task?.status ?? '').toLowerCase());

    const shared = {
      tasks: [],
      at: 0,
      paneVisible: false,
      listeners: new Set(),
      timer: null,
    };
    const notifyShared = () => {
      for (const listener of [...shared.listeners]) {
        try {
          listener();
        } catch {
          // A broken subscriber must not stop the others.
        }
      }
    };
    const setPaneVisible = (visible) => {
      if (shared.paneVisible === visible) return;
      shared.paneVisible = visible === true;
      notifyShared();
    };
    async function refreshSharedTasks() {
      try {
        const response = await fetch('/plugin/ghost-download/tasks', { credentials: 'same-origin' });
        const data = await response.json();
        shared.tasks = Array.isArray(data?.tasks) ? data.tasks : [];
        shared.at = Date.now();
      } catch {
        // Keep the last known snapshot; a failed poll is not "nothing is running".
      }
      notifyShared();
    }
    /**
     * Subscribe to the shared queue.
     *
     * The poller runs only while at least one component is mounted AND the page is
     * visible; the host caches the route, but a hidden tab should not keep asking.
     */
    function useSharedTasks() {
      const [, force] = useState(0);
      useEffect(() => {
        const listener = () => force((n) => n + 1);
        shared.listeners.add(listener);
        if (shared.timer === null) {
          const tick = () => {
            if (document.visibilityState === 'visible') refreshSharedTasks();
          };
          shared.timer = setInterval(tick, 2500);
          tick();
        }
        return () => {
          shared.listeners.delete(listener);
          if (shared.listeners.size === 0 && shared.timer !== null) {
            clearInterval(shared.timer);
            shared.timer = null;
          }
        };
      }, []);
      return shared.tasks;
    }

    const STRIP_COLLAPSED_KEY = 'ghost-download:strip-collapsed';
    const readStripCollapsed = () => {
      try {
        return window.localStorage.getItem(STRIP_COLLAPSED_KEY) === '1';
      } catch {
        return false;
      }
    };
    const writeStripCollapsed = (value) => {
      try {
        window.localStorage.setItem(STRIP_COLLAPSED_KEY, value ? '1' : '0');
      } catch {
        // storage disabled: the choice simply does not persist
      }
    };

    /** Aggregate the queue into the three numbers the strip shows. */
    function summarise(tasks) {
      const active = tasks.filter(isActiveTask);
      if (active.length === 0) return null;
      const withBytes = active.filter((task) => Number.isFinite(task?.receivedBytes) && Number.isFinite(task?.fileSize) && task.fileSize > 0);
      const progress = withBytes.length > 0
        // Weighted by size, so a 4 GB file at 10% does not read like a 4 KB one at 100%.
        ? Math.round(withBytes.reduce((sum, t) => sum + (t.receivedBytes / t.fileSize), 0) / withBytes.length * 100)
        : Math.round(active.reduce((sum, t) => sum + (Number(t?.progress) || 0), 0) / active.length);
      const speed = active.reduce((sum, task) => sum + (Number(task?.speedBps) || 0), 0);
      return { count: active.length, progress, speed };
    }
    const formatSpeed = (bytesPerSecond) => {
      if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '';
      const units = ['B/s', 'KB/s', 'MB/s', 'GB/s'];
      let value = bytesPerSecond;
      let unit = 0;
      while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
      }
      return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
    };

    /** The thin strip above the composer. User-facing only; the model never sees it. */
    function ComposerStrip() {
      const tasks = useSharedTasks();
      const [collapsed, setCollapsed] = useState(readStripCollapsed);
      const summary = summarise(tasks);
      // The sidebar pane shows the same queue in full; showing both is noise.
      if (summary === null || shared.paneVisible) return null;
      const toggle = () => {
        const next = !collapsed;
        setCollapsed(next);
        writeStripCollapsed(next);
      };
      const bar = h('div', {
        key: 'bar',
        style: {
          height: 3, borderRadius: 2, overflow: 'hidden',
          background: 'var(--dsw-alias-border-l1)',
        },
      }, h('div', {
        style: {
          width: `${Math.max(0, Math.min(100, summary.progress))}%`,
          height: '100%',
          background: 'var(--dsw-alias-brand-primary)',
          transition: 'width 300ms ease-out',
        },
      }));
      const speedText = formatSpeed(summary.speed);
      const label = collapsed
        ? `⬇ ${summary.count}`
        : `⬇ ${summary.count} 项下载中 · ${summary.progress}%${speedText ? ` · ${speedText}` : ''}`;
      return h('div', {
        style: {
          display: 'flex', alignItems: 'center', gap: 10,
          padding: collapsed ? '2px 10px' : '6px 10px',
          margin: '0 0 6px',
          borderRadius: 8,
          border: '1px solid var(--dsw-alias-border-l1)',
          background: 'var(--dsw-alias-bg-layer-2)',
          fontSize: 12,
          color: 'var(--dsw-alias-label-secondary)',
        },
      }, [
        h('span', { key: 't', style: { whiteSpace: 'nowrap' } }, label),
        collapsed ? null : h('div', { key: 'b', style: { flex: 1, minWidth: 60 } }, bar),
        h('button', {
          key: 'c',
          type: 'button',
          title: collapsed ? '展开下载条' : '折叠下载条（不影响下载）',
          'aria-label': collapsed ? '展开下载条' : '折叠下载条',
          onClick: toggle,
          style: {
            flexShrink: 0, border: 'none', background: 'transparent', cursor: 'pointer',
            color: 'var(--dsw-alias-label-secondary)', fontSize: 12, padding: '0 2px',
            fontFamily: 'inherit',
          },
        }, collapsed ? '▸' : '▾'),
      ]);
    }

    /**
     * The download card, rendered in place of the `ghost_download` tool row.
     *
     * `tool.call.toolview` is keyed by wire tool name, so this is the sanctioned way
     * to own one tool's card. Placement is therefore exact: the card IS the call.
     * The submission is looked up by `callId`, which the host records at submit time
     * and the view receives as a prop — no timestamp or sequence guessing.
     */
    function GhostDownloadRow(props) {
      const callId = props?.callId;
      const phase = props?.phase;
      const block = props?.block;
      const tasks = useSharedTasks();
      const [items, setItems] = useState(null);

      useEffect(() => {
        if (typeof callId !== 'string' || callId === '') return undefined;
        let alive = true;
        fetch(`/plugin/ghost-download/submissions?call=${encodeURIComponent(callId)}`, { credentials: 'same-origin' })
          .then((response) => response.json())
          .then((data) => {
            if (!alive) return;
            const entries = Array.isArray(data?.entries) ? data.entries : [];
            setItems(entries.flatMap((entry) => (Array.isArray(entry.items) ? entry.items : [])));
          })
          .catch(() => {
            if (alive) setItems([]);
          });
        return () => { alive = false; };
      }, [callId]);

      // A call made before this plugin version has no recorded submission. Fall
      // back to the arguments so the row still says what was asked for, instead of
      // rendering an empty header where the generic row used to be.
      const fromArgs = (() => {
        if (items !== null && items.length > 0) return null;
        const raw = settled ? block?.call?.argsRaw : block?.argsRaw;
        if (typeof raw !== 'string' || raw === '') return null;
        try {
          const parsed = JSON.parse(raw);
          const urls = Array.isArray(parsed?.urls) ? parsed.urls.filter((u) => typeof u === 'string') : [];
          if (urls.length === 0) return null;
          return urls.map((url) => {
            const scheme = (/^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1] ?? '').toLowerCase();
            const path = url.split('?')[0].split('#')[0].toLowerCase();
            const kind = path.endsWith('.m3u8') ? 'HLS' : path.endsWith('.mpd') ? 'DASH' : undefined;
            return { taskId: undefined, url, name: '', scheme, ...(kind ? { kind } : {}) };
          });
        } catch {
          return null;
        }
      })();

      const failed = phase === 'result' && block?.isError === true;
      const settled = phase === 'result';
      const rows = items !== null && items.length > 0 ? items : (fromArgs ?? []);
      const headline = failed
        ? '⬇ 下载提交失败'
        : rows.length === 0
          ? (settled ? '⬇ 下载' : '⬇ 正在提交下载…')
          : `⬇ 下载 · ${rows.length} 项`;
      const byId = new Map(tasks.map((task) => [task.id, task]));
      const cell = { padding: '5px 8px', borderTop: '1px solid var(--dsw-alias-border-l1)' };
      const errorText = failed
        ? (Array.isArray(block?.content)
          ? block.content.filter((part) => part?.type === 'text').map((part) => part.text).join('\n')
          : '')
        : '';
      return h('div', {
        'data-tool': 'ghost_download',
        style: {
          margin: '6px 0',
          border: '1px solid var(--dsw-alias-border-l1)',
          borderRadius: 10,
          overflow: 'hidden',
          fontSize: 12,
          background: 'var(--dsw-alias-bg-layer-2)',
          color: 'var(--dsw-alias-label-secondary)',
        },
      }, [
        h('div', {
          key: 'h',
          style: { padding: '7px 10px', fontWeight: 500, color: 'var(--dsw-alias-label-primary)' },
        }, headline),
        errorText === ''
          ? null
          : h('div', {
            key: 'e',
            style: { padding: '6px 10px', borderTop: '1px solid var(--dsw-alias-border-l1)', color: 'var(--dsw-alias-state-error-primary)', whiteSpace: 'pre-wrap' },
          }, errorText),
        rows.length === 0
          ? null
          : h('table', { key: 't', style: { width: '100%', borderCollapse: 'collapse' } }, [
            h('tbody', { key: 'b' }, rows.slice(0, 5).map((item, index) => {
              const live = byId.get(item.taskId);
              const status = String(live?.status ?? '').toLowerCase();
              const progress = Number.isFinite(live?.progress) ? ` ${live.progress}%` : '';
              return h('tr', { key: item.taskId ?? index }, [
                h('td', { key: 'n', style: { ...cell, color: 'var(--dsw-alias-label-primary)', wordBreak: 'break-all' } },
                  item.name || '（等待 Ghost 命名）'),
                h('td', { key: 'u', style: { ...cell, wordBreak: 'break-all' } }, item.url || ''),
                h('td', { key: 'p', style: { ...cell, whiteSpace: 'nowrap' } },
                  item.kind ? `${item.scheme} · ${item.kind}` : (item.scheme || '')),
                h('td', { key: 's', style: { ...cell, whiteSpace: 'nowrap' } }, `${status}${progress}`),
              ]);
            })),
          ]),
        rows.length > 5
          ? h('div', { key: 'm', style: { padding: '6px 10px', borderTop: '1px solid var(--dsw-alias-border-l1)' } },
            `还有 ${rows.length - 5} 项`)
          : null,
      ]);
    }

    function Pane(props) {
      // The sidebar and the strip show the same queue; the pane announces itself so
      // the strip can step aside instead of duplicating it.
      const visible = props && props.visible === true;
      useEffect(() => {
        setPaneVisible(visible);
        return () => setPaneVisible(false);
      }, [visible]);
      return h(PaneBoundary, null, h(QueuePane, { visible: props && props.visible }));
    }

    /**
     * Register the tab on DSH's own right-sidebar registry (no better-sidebar
     * present). Type first, slot second: a type without its body shows the host's
     * "nothing can view this" face forever, so a slot failure rolls the type back.
     */
    function registerNative(ctx, tabs) {
      const disposers = [];
      const dispose = () => {
        while (disposers.length > 0) {
          const off = disposers.pop();
          try {
            off();
          } catch (error) {
            console.warn('[ghost-download] native tab cleanup failed:', error);
          }
        }
      };
      try {
        disposers.push(toDisposer(tabs.register({
          id: TAB_ID,
          kind: TAB_ID,
          multiple: false,
          // A third-party page never outranks a built-in one.
          priority: 'extension',
          title: () => STR.tabTitle,
          guide: [{
            id: TAB_ID,
            order: TAB_ORDER,
            title: () => STR.tabTitle,
            description: () => STR.tabDescription,
            // The host calls icon({ size }); DownloadIcon reads props.size.
            icon: (iconProps) => h(DownloadIcon, { size: (iconProps && iconProps.size) || 18 }),
          }],
        })));
        disposers.push(toDisposer(ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
          name: 'sidebar.right.pane.tab',
          key: TAB_ID,
          // Keyed slot bodies receive service props; this pane needs none.
          inject: () => ({}),
        }, Pane))));
      } catch (error) {
        console.warn('[ghost-download] native tab registration failed:', error);
        dispose();
        return undefined;
      }
      return dispose;
    }

    // ── settings card (plugins.row.config) ────────────────────────────────
    // Master switch first, then execution, then behaviour — the order a reader
    // needs to decide whether any of the rest applies.
    const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
    const C = {
      text: 'var(--dsw-alias-label-primary)',
      dim: 'var(--dsw-alias-label-secondary)',
      border: 'var(--dsw-alias-border-l1)',
      brand: 'var(--dsw-alias-brand-primary)',
      error: 'var(--dsw-alias-state-error-primary)',
      field: 'var(--dsw-alias-bg-layer-2)',
    };
    const CARD = { border: `1px solid ${C.border}`, borderRadius: 12, padding: '18px 20px', marginBottom: 14 };
    const CARD_TITLE = { fontSize: 15, fontWeight: 600, margin: '0 0 6px', color: C.text };
    const CARD_DESC = { fontSize: 13, lineHeight: 1.55, color: C.dim, margin: '0 0 14px' };
    const ROWS = { background: C.field, border: `1px solid ${C.border}`, borderRadius: 10, overflow: 'hidden' };
    const ROW = { padding: '14px 16px' };
    const ROW_TITLE = { fontSize: 13.5, fontWeight: 600, color: C.text, margin: 0 };
    const ROW_DESC = { fontSize: 12.5, lineHeight: 1.5, color: C.dim, margin: '4px 0 0' };
    const FIELD = {
      width: '100%', boxSizing: 'border-box', padding: '8px 10px',
      fontSize: 13, lineHeight: 1.4, color: C.text, background: 'var(--dsw-alias-bg-base, transparent)',
      border: `1px solid ${C.border}`, borderRadius: 8, outline: 'none',
      fontFamily: 'inherit', transition: `border-color 140ms ${EASE_OUT}`,
    };
    const press = (extra) => ({
      ...extra,
      onPointerDown: (event) => { event.currentTarget.style.transform = 'scale(0.97)'; },
      onPointerUp: (event) => { event.currentTarget.style.transform = 'scale(1)'; },
      onPointerLeave: (event) => { event.currentTarget.style.transform = 'scale(1)'; },
    });

    function GSwitch(props) {
      const on = props.value === true;
      return h('label', {
        style: { position: 'relative', display: 'inline-flex', flexShrink: 0, cursor: 'pointer', paddingTop: 2 },
      }, [
        h('span', {
          key: 'track', 'aria-hidden': true,
          style: {
            position: 'relative', width: 44, height: 24, borderRadius: 999,
            background: on ? C.text : C.border,
            transition: `background-color 160ms ${EASE_OUT}`,
          },
        }, [
          h('span', {
            key: 'knob',
            style: {
              position: 'absolute', top: 3, left: on ? 23 : 3, width: 18, height: 18, borderRadius: '50%',
              background: on ? 'var(--dsw-alias-bg-base, #111)' : 'var(--dsw-alias-label-secondary)',
              transition: `left 160ms ${EASE_OUT}, background-color 160ms ${EASE_OUT}`,
            },
          }),
        ]),
        h('input', {
          key: 'cb', type: 'checkbox', checked: on,
          onChange: (event) => props.onChange(event.target.checked),
          style: { position: 'absolute', opacity: 0, width: 0, height: 0 },
        }),
      ]);
    }

    const num = (value, fallback) => (Number.isFinite(value) ? value : fallback);

    /** Every editable Config field, in card order. */
    const FIELDS = [
      'enabled',
      'ghdPath',
      'pollIntervalMs',
      'blockShellDownloads',
      'maxUrlsPerCall',
      'waitLimitSeconds',
      'watchLimitMinutes',
      'maxOutputChars',
      'maxErrorChars',
      'allowedUrlSchemes',
      'controlRemoveEnabled',
      'noticeIncludePath',
    ];

    /** Array fields compare by content, so a re-created but equal list is not "dirty". */
    function sameValue(a, b) {
      if (Array.isArray(a) || Array.isArray(b)) {
        const left = Array.isArray(a) ? a : [];
        const right = Array.isArray(b) ? b : [];
        return left.length === right.length && left.every((item, index) => item === right[index]);
      }
      return a === b;
    }

    /**
     * A cleared number input must clear the field, not write `0`.
     *
     * `Number('')` is 0, which every `.min()` in the row schema rejects — the save
     * would fail with a confusing Host error. An empty box therefore maps to
     * `undefined`, which the writer turns into `unset` so the default applies.
     */
    function numOf(value) {
      if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
      const text = String(value ?? '').trim();
      if (text === '') return undefined;
      const parsed = Number(text);
      return Number.isFinite(parsed) ? parsed : undefined;
    }

    function SettingsCard(props) {
      const form = props.ownerForm;
      const view = props.view ?? 'page';
      /**
       * The controller's snapshot is the single source of truth: it is a stable
       * reference that the Host replaces on every accepted write, so `served`
       * doubles as the saved baseline. A local baseline copy would go stale the
       * moment the Host accepted a write, pinning the Save button on forever.
       */
      const [snap, setSnap] = useState(null);
      const [draft, setDraft] = useState(null);
      /** Set after a successful save so the buttons react even if the Host does not re-push. */
      const [confirmed, setConfirmed] = useState(null);
      const [status, setStatus] = useState({ kind: 'idle', error: null });

      useEffect(() => {
        if (!form || typeof form.getSnapshot !== 'function') return undefined;
        const read = () => {
          try {
            setSnap(form.getSnapshot());
          } catch (error) {
            setSnap({ status: 'error', error: messageOf(error) });
          }
        };
        read();
        if (typeof form.subscribe === 'function') return form.subscribe(read);
        return undefined;
      }, [form]);

      const loading = snap === null || snap?.status === 'loading';
      // `unavailable` means the Host does not serve this entry's namespace: there
      // is nothing to edit, and rendering defaults would invite a write that the
      // Host can only refuse.
      const unavailable = snap?.status === 'unavailable';
      const readFailed = snap?.status === 'error';
      const writable = snap?.writable !== false;

      /** The last state the Host confirmed (or the live snapshot). */
      const served = confirmed ?? snap?.value ?? null;
      useEffect(() => {
        // Any new snapshot is authoritative: drop the optimistic baseline and the
        // draft along with it, so a Host-side change is picked up.
        if (snap?.value === undefined) return;
        setConfirmed(null);
        setDraft(snap.value);
      }, [snap]);

      if (view === 'summary') {
        const value = served;
        const path = typeof value?.ghdPath === 'string' ? value.ghdPath : '';
        const poll = num(value?.pollIntervalMs, 5000);
        return h('span', { style: { fontSize: 12.5, color: C.dim } },
          loading ? '读取中…' : unavailable ? '不可配置' : `${path === '' ? 'ghd 自动探测' : path} · ${poll}ms`);
      }

      if (!form) {
        return h('p', { style: { fontSize: 13, color: C.dim, margin: '12px 0' } }, '没有可配置项：未找到本行的配置控制器。');
      }
      if (readFailed) {
        return h('p', { style: { fontSize: 13, color: C.error, margin: '12px 0' } }, `读取配置失败：${snap.error}`);
      }
      if (unavailable) {
        return h('p', { style: { fontSize: 13, color: C.dim, margin: '12px 0' } }, '没有可配置项：当前 profile 未提供本插件的配置。');
      }
      if (loading || draft === null) {
        return h('p', { style: { fontSize: 13, color: C.dim, margin: '12px 0' } }, '读取配置中…');
      }

      const ghdPath = typeof draft.ghdPath === 'string' ? draft.ghdPath : '';
      const poll = num(draft.pollIntervalMs, 5000);
      const dirty = FIELDS.some((field) => !sameValue(draft[field], served?.[field]));
      const saving = status.kind === 'saving';
      const editable = writable && !saving;
      const update = (patch) => setDraft({ ...draft, ...patch });

      /**
       * Write only the fields that actually changed.
       *
       * `ConfigForm.set`/`unset` return `Promise<boolean>` — `true` for Host
       * acceptance, `false` for a refusal or a skipped write. Treating the
       * promise as an object (the old `'revision' in answer` check) reported
       * "已保存" for writes the Host had rejected, and a whole-document write
       * would additionally pin every field as a user override, so a later
       * default change could never reach them again.
       */
      const commit = async (next) => {
        setStatus({ kind: 'saving', error: null });
        try {
          let rejected = 0;
          for (const field of FIELDS) {
            const before = served?.[field];
            const after = next[field];
            if (sameValue(after, before)) continue;
            const accepted = after === undefined
              ? await form.unset(field)
              : await form.set(field, after);
            if (accepted !== true) rejected += 1;
          }
          if (rejected > 0) {
            setStatus({
              kind: 'error',
              error: `保存被拒绝：Host 未接受 ${rejected} 项写入（配置可能只读，或已被其他窗口改动）。`,
            });
            return;
          }
          setConfirmed(next);
          setDraft(next);
          setStatus({ kind: 'saved', error: null });
        } catch (error) {
          setStatus({ kind: 'error', error: messageOf(error) });
        }
      };

      const textRow = (label, hint, value, onChange, extra = {}) => h('div', {
        style: { ...ROW, borderTop: extra.first ? 'none' : `1px solid ${C.border}` },
      }, [
        h('p', { key: 'l', style: { ...ROW_TITLE, marginBottom: 8 } }, label),
        h('input', {
          key: 'i', ...FIELD, value,
          onChange: (event) => onChange(event.target.value),
          onFocus: (event) => { event.currentTarget.style.borderColor = C.brand; },
          onBlur: (event) => { event.currentTarget.style.borderColor = C.border; },
          ...extra.input,
        }),
        hint ? h('p', { key: 'h', style: { ...ROW_DESC, marginTop: 8 } }, hint) : null,
      ]);

      const switchRow = (key, label, hint, value, onChange, first) => h('div', {
        key,
        style: {
          ...ROW, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between',
          gap: 18, borderTop: first ? 'none' : `1px solid ${C.border}`,
        },
      }, [
        h('div', { key: 'c', style: { minWidth: 0 } }, [
          h('p', { key: 't', style: ROW_TITLE }, label),
          h('p', { key: 'd', style: ROW_DESC }, hint),
        ]),
        h(GSwitch, { key: 's', value, onChange }),
      ]);

      /** A multi-line text area, for lists that read better one item per line. */
      const areaRow = (label, hint, value, onChange, extra = {}) => h('div', {
        style: { ...ROW, borderTop: extra.first ? 'none' : `1px solid ${C.border}` },
      }, [
        h('p', { key: 'l', style: { ...ROW_TITLE, marginBottom: 8 } }, label),
        h('textarea', {
          key: 'i', ...FIELD, value, rows: extra.rows ?? 4,
          spellCheck: false,
          style: { ...FIELD, resize: 'vertical', fontFamily: 'ui-monospace, monospace', lineHeight: 1.5 },
          onChange: (event) => onChange(event.target.value),
          onFocus: (event) => { event.currentTarget.style.borderColor = C.brand; },
          onBlur: (event) => { event.currentTarget.style.borderColor = C.border; },
          ...extra.input,
        }),
        hint ? h('p', { key: 'h', style: { ...ROW_DESC, marginTop: 8 } }, hint) : null,
      ]);

      return h('div', { style: { fontSize: 13, color: C.text, maxWidth: 760 } }, [
        h('section', { key: 'master', style: CARD }, [
          h('p', { key: 't', style: CARD_TITLE }, '总开关'),
          h('p', { key: 'd', style: CARD_DESC }, '关闭后 6 个 ghost_* 工具不再注册，下面的设置保留。'),
          h('div', { key: 'box', style: ROWS },
            switchRow('enabled', '启用 Ghost Downloader 工具',
              '把下载交给本机 Ghost 队列，并允许智能体提交、查询、控制任务。',
              draft.enabled !== false, (value) => update({ enabled: value }), true)),
        ]),

        h('section', { key: 'cli', style: CARD }, [
          h('p', { key: 't', style: CARD_TITLE }, '执行器'),
          h('p', { key: 'd', style: CARD_DESC }, 'ghd 的位置与调用节奏。留空路径时使用 PATH 中的 ghd。'),
          h('div', { key: 'box', style: ROWS }, [
            textRow('ghd.exe 路径', '也可用环境变量 GHOST_GHD（兼容 GHD_PATH）指定。', ghdPath,
              (value) => update({ ghdPath: value }),
              { first: true, input: { placeholder: 'C:\\Program Files\\Ghost Downloader\\bin\\ghd.exe' } }),
            textRow('后台轮询间隔（毫秒）', '下载完成后多久检查一次状态。越小越及时，也越费资源。', poll,
              (value) => update({ pollIntervalMs: numOf(value) }),
              { input: { type: 'number', min: 1000, step: 500 } }),
            textRow('后台监视时限（分钟）', '单个任务最多被监视多久，超过后停止轮询并通知会话。',
              num(draft.watchLimitMinutes, 30),
              (value) => update({ watchLimitMinutes: numOf(value) }),
              { input: { type: 'number', min: 1, step: 5 } }),
          ]),
        ]),

        h('section', { key: 'limits', style: CARD }, [
          h('p', { key: 't', style: CARD_TITLE }, '限制'),
          h('p', { key: 'd', style: CARD_DESC }, '控制一次调用能提交多少、能等多久、能返回多少内容。'),
          h('div', { key: 'box', style: ROWS }, [
            textRow('单次最多链接数', '一次 ghost_download 接受的链接上限。', num(draft.maxUrlsPerCall, 50),
              (value) => update({ maxUrlsPerCall: numOf(value) }),
              { first: true, input: { type: 'number', min: 1, step: 10 } }),
            textRow('同步等待上限（秒）', 'ghost_download / ghost_wait 最长阻塞时间。', num(draft.waitLimitSeconds, 3600),
              (value) => update({ waitLimitSeconds: numOf(value) }),
              { input: { type: 'number', min: 10, step: 60 } }),
            textRow('成功输出上限（字符）', '回传给模型的正文上限。', num(draft.maxOutputChars, 20000),
              (value) => update({ maxOutputChars: numOf(value) }),
              { input: { type: 'number', min: 500, step: 1000 } }),
            textRow('失败输出上限（字符）', '调用失败时附带原始输出的上限。', num(draft.maxErrorChars, 2000),
              (value) => update({ maxErrorChars: numOf(value) }),
              { input: { type: 'number', min: 200, step: 200 } }),
          ]),
        ]),

        h('section', { key: 'security', style: CARD }, [
          h('p', { key: 't', style: CARD_TITLE }, '安全'),
          h('p', { key: 'd', style: CARD_DESC },
            '这是把下载收敛到 Ghost 之后的限权面：限制能提交什么、能删什么。'),
          h('div', { key: 'box', style: ROWS }, [
            areaRow('允许的协议', '一行一个。不在列表里的链接会被直接拒绝，ghost_probe 同样受限。',
              (Array.isArray(draft.allowedUrlSchemes) && draft.allowedUrlSchemes.length > 0
                ? draft.allowedUrlSchemes
                : ['http', 'https', 'ftp', 'magnet', 'ed2k']).join('\n'),
              (value) => update({
                allowedUrlSchemes: String(value)
                  .split(/\r?\n/)
                  .map((line) => line.trim().toLowerCase())
                  .filter((line) => line !== ''),
              }),
              { first: true, rows: 5 }),
            switchRow('remove', '允许删除任务',
              '关闭后 ghost_control 的 remove 会从工具的参数枚举里消失。'
              + '注意 remove 会连同该任务尚未完成的文件一起删除。',
              draft.controlRemoveEnabled !== false,
              (value) => update({ controlRemoveEnabled: value })),
          ]),
        ]),

        h('section', { key: 'behaviour', style: CARD }, [
          h('p', { key: 't', style: CARD_TITLE }, '行为'),
          h('p', { key: 'd', style: CARD_DESC }, '决定是否拦截其他下载方式，以及后台通知里暴露多少信息。'),
          h('div', { key: 'box', style: ROWS }, [
            switchRow('block', '拦截 curl -o / wget',
              '把这些 shell 下载改道到 ghost_download，避免绕过队列。',
              draft.blockShellDownloads !== false,
              (value) => update({ blockShellDownloads: value }), true),
            switchRow('notice', '完成通知附带文件路径',
              '关闭后通知里只显示文件名，路径不出现在会话记录里；智能体需要时再用 ghost_task 查。',
              draft.noticeIncludePath !== false,
              (value) => update({ noticeIncludePath: value })),
          ]),
        ]),

        h('div', { key: 'footer', style: { display: 'flex', alignItems: 'center', gap: 10, marginTop: 18 } }, [
          h('button', {
            key: 'save', type: 'button',
            ...press({
              disabled: !dirty || !editable,
              onClick: () => { void commit({ ...draft, ghdPath: ghdPath.trim() }); },
              style: {
                padding: '8px 18px', fontSize: 13, fontWeight: 500, lineHeight: 1.2,
                borderRadius: 8, border: '1px solid transparent',
                background: C.text, color: 'var(--dsw-alias-bg-base, #111)',
                cursor: dirty ? 'pointer' : 'default', opacity: dirty ? 1 : 0.45,
                transition: `transform 140ms ${EASE_OUT}, opacity 140ms ${EASE_OUT}`, fontFamily: 'inherit',
              },
            }),
          }, status.kind === 'saving' ? '保存中…' : '保存'),
          h('button', {
            key: 'reset', type: 'button',
            ...press({
              disabled: !dirty || saving,
              onClick: () => { setDraft(served ?? null); setStatus({ kind: 'idle', error: null }); },
              style: {
                padding: '8px 14px', fontSize: 13, lineHeight: 1.2, borderRadius: 8,
                border: '1px solid transparent', background: 'transparent',
                color: C.dim, cursor: dirty ? 'pointer' : 'default', opacity: dirty ? 1 : 0.5,
                transition: `transform 140ms ${EASE_OUT}`, fontFamily: 'inherit',
              },
            }),
          }, '重置'),
          h('span', {
            key: 'status', role: 'status',
            style: {
              marginLeft: 'auto', fontSize: 12.5,
              color: status.kind === 'error' ? C.error : C.dim,
              minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            },
          }, status.kind === 'error'
            ? (status.error ?? '保存失败')
            : status.kind === 'saved' ? '已保存' : writable ? '' : '当前档位只读'),
        ]),
      ]);
    }

    return {
      inject: ['slots', 'configForms'],
      apply(ctx) {
        // Two channels can host this pane: dsh-better-sidebar's registry
        // (preferred) and DSH's own tab registry. Exactly ONE may own it —
        // registerTab already mirrors a native type + guide entry for every
        // descriptor, so registering both would show the page twice and collide
        // on the same id.
        let channel = null; // 'better' | 'native' | null
        let disposeChannel = null;
        // The betterSidebar instance whose registerTab already threw. Without
        // this, every later `sidebarRightTabs` change would tear the native tab
        // down just to retry a registration that keeps failing.
        let betterRejected = null;

        const teardown = () => {
          const off = disposeChannel;
          disposeChannel = null;
          channel = null;
          if (off === null) return;
          try {
            off();
          } catch (error) {
            console.warn('[ghost-download] tab teardown failed:', error);
          }
        };

        /** Pick a channel from what the context currently offers; idempotent. */
        const sync = (scope) => {
          const get = (name) => {
            try {
              return scope.get(name);
            } catch {
              return undefined;
            }
          };
          const better = get('betterSidebar');
          const tabs = get('sidebarRightTabs');
          // A rejected instance is not retried; a NEW one (plugin reload) is.
          const wanted = better !== betterRejected && typeof better?.registerTab === 'function'
            ? 'better'
            : typeof tabs?.register === 'function' ? 'native' : null;
          if (wanted === null || channel === wanted) return;
          teardown();
          if (wanted === 'better') {
            try {
              disposeChannel = toDisposer(scope.effect(() => better.registerTab({
                id: TAB_ID,
                title: () => STR.tabTitle,
                description: () => STR.tabDescription,
                icon: (size) => h(DownloadIcon, { size: size || 18 }),
                order: TAB_ORDER,
                // Required: the tab body is rendered as createElement(component),
                // so a missing component is exactly React error #130.
                component: Pane,
              }), 'ghost-download: better-sidebar tab'));
              channel = 'better';
            } catch (error) {
              // A duplicate id (stale registry after a reload) must not take the
              // whole client down: remember the failure and fall through to the
              // native channel instead.
              console.warn('[ghost-download] betterSidebar.registerTab failed:', error);
              betterRejected = better;
              disposeChannel = null;
              channel = null;
            }
          }
          if (channel === null && typeof tabs?.register === 'function') {
            disposeChannel = registerNative(ctx, tabs) || null;
            channel = disposeChannel === null ? null : 'native';
          }
        };

        // `betterSidebar` is optional (third-party service), so the native
        // registry injection is the one that must resolve; the better-sidebar one
        // only exists to notice a LATE arrival and hand the tab over.
        let tabsScope = null;
        ctx.inject(['sidebarRightTabs'], (scope) => {
          tabsScope = scope;
          sync(scope);
          return () => {
            tabsScope = null;
            if (channel === 'native') teardown();
          };
        });
        ctx.inject(['betterSidebar'], (scope) => {
          sync(scope);
          return () => {
            if (channel !== 'better') return;
            teardown();
            // better-sidebar unloaded: fall back to the native channel instead of
            // leaving the pane gone until the next reload.
            if (tabsScope !== null) sync(tabsScope);
          };
        });

        // ── settings card ───────────────────────────────────────────────────
        // `settings.describe` keys every form by the LOADER ENTRY's
        // `options.id` (`ns: entry.options.id` in the Host projection), which for
        // a patch row is its patch id — `ghost-download`, not `include:...`.
        // `configForms.get()` NEVER returns undefined: it creates a controller for
        // whatever id it is given, so the old `include:`-then-bare probe loop
        // always stopped at the FIRST candidate and bound the card to a namespace
        // the Host does not serve — the form then read `unavailable` forever.
        const ROW_ID = 'ghost-download';
        const NS = ROW_ID;
        let ownerForm;
        try {
          if (typeof ctx.configForms?.get === 'function') ownerForm = ctx.configForms.get(NS);
        } catch {
          ownerForm = undefined;
        }
        // ── conversation UI (user-facing only, never sent to the model) ──
        if (DOWNLOAD_UI_ENABLED && typeof ctx.slots?.inject === 'function') {
          try {
            ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
              name: 'conversation.composer.dock',
              id: 'ghost-download-strip',
              order: 20,
            }, ComposerStrip));
          } catch (error) {
            console.warn('[ghost-download] composer strip registration failed:', error);
          }
          try {
            // Keyed by the wire tool name: this card IS the ghost_download call, so
            // it sits exactly where the call happened instead of at the turn's end.
            ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
              name: 'tool.call.toolview',
              key: 'ghost_download',
            }, GhostDownloadRow));
          } catch (error) {
            console.warn('[ghost-download] tool view registration failed:', error);
          }
        }

        if (ownerForm !== undefined && typeof ctx.slots?.inject === 'function') {
          ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
            name: 'plugins.row.config',
            key: '@local/dsh-ghost-download#' + ROW_ID,
            locale: '@local/dsh-ghost-download',
          }, (props) => h(SettingsCard, { ...props, ownerForm })));
        }
      },
    };
  },
});
