import React, { useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Layers,
  Play,
  Search,
  Send,
  Terminal,
} from 'lucide-react';
import {
  COMMAND_CATALOG,
  COMMAND_CATEGORIES,
  COMMANDS_BY_CATEGORY,
} from '../shared/commandCatalog.ts';
import {
  BOT_BRAND_NAME,
  BOT_OWNER_NAME,
  type BotSessionInfo,
  type CommandCategory,
  type MenuCarouselDeck,
} from '../shared/types.ts';

interface CommandsExplorerProps {
  sessions: BotSessionInfo[];
  disabledCommands: string[];
  isAdmin: boolean;
  onToggleCommand: (name: string, disabled: boolean) => Promise<void>;
}

interface TestReply {
  id: string;
  input: string;
  text: string;
  imageDataUrl?: string;
  carouselDecks?: MenuCarouselDeck[];
  status: 'ok' | 'error' | 'blocked';
  latencyMs?: number;
  at: string;
}

const QUICK_TESTS = [
  '.menu',
  '.allmenu',
  '.owner',
  '.alive',
  '.ping',
  '.vv',
  '.antidelete',
  '.statusreact',
  '.tagall Meeting at 8 PM',
  '.antilink on',
  '.play Alan Walker Faded',
  '.currency 100 USD PKR',
  '.calc (25 * 4) + 12.5',
  '.ayat',
];

const PAGE_SIZE = 50;
const HERO_ART = '/assets/us-mod-md-v2-owner-pic.jpg';
const EMBLEM_ART = '/assets/us-mod-md-v2-badge.png';

function shortCategoryKey(cat: CommandCategory): string {
  return cat.split(' ')[0].toLowerCase();
}

export function CommandsExplorer({
  sessions,
  disabledCommands,
  isAdmin,
  onToggleCommand,
}: CommandsExplorerProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'All' | CommandCategory>('All');
  const [page, setPage] = useState(1);
  const [selectedSessionId, setSelectedSessionId] = useState<string>(sessions[0]?.id ?? '');
  const [cmdInput, setCmdInput] = useState('.menu');
  const [running, setRunning] = useState(false);
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const menuCarouselRef = useRef<HTMLDivElement | null>(null);
  const tableSectionRef = useRef<HTMLElement | null>(null);
  const sandboxRef = useRef<HTMLElement | null>(null);

  const [history, setHistory] = useState<TestReply[]>([
    {
      id: 'welcome',
      input: '.alive',
      text: `BOT NAME  ~ ${BOT_BRAND_NAME}\nOWNER     ~ ${BOT_OWNER_NAME}\n\nLite Fast Engine online with ${COMMAND_CATALOG.length} essential commands across ${COMMAND_CATEGORIES.length} categories.\nBrowse the menu cards below or run .menu / .owner above to preview live WhatsApp cards.`,
      status: 'ok',
      latencyMs: 1,
      at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);

  const disabledSet = useMemo(() => new Set(disabledCommands), [disabledCommands]);

  const filteredCommands = useMemo(() => {
    const q = search.trim().toLowerCase();
    return COMMAND_CATALOG.filter((cmd) => {
      if (category !== 'All' && cmd.category !== category) return false;
      if (!q) return true;
      return (
        cmd.name.toLowerCase().includes(q) ||
        cmd.description.toLowerCase().includes(q) ||
        cmd.category.toLowerCase().includes(q) ||
        (cmd.aliases?.some((a) => a.toLowerCase().includes(q)) ?? false)
      );
    });
  }, [search, category]);

  const totalPages = Math.max(1, Math.ceil(filteredCommands.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedCommands = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredCommands.slice(start, start + PAGE_SIZE);
  }, [filteredCommands, safePage]);

  async function runCommand(rawInput: string) {
    const trimmed = rawInput.trim();
    if (!trimmed) return;
    setRunning(true);
    const t0 = performance.now();
    try {
      const res = await fetch('/api/commands/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: selectedSessionId || undefined,
          input: trimmed,
        }),
      });
      const latencyMs = Math.max(1, Math.round(performance.now() - t0));
      const data = (await res.json()) as {
        result?: {
          text: string;
          imageDataUrl?: string;
          carouselDecks?: MenuCarouselDeck[];
          status: 'ok' | 'error' | 'blocked';
        };
        error?: string;
      };
      const reply: TestReply = {
        id: `${Date.now()}_${Math.random()}`,
        input: trimmed,
        text: data.result?.text || data.error || 'No response.',
        imageDataUrl: data.result?.imageDataUrl,
        carouselDecks: data.result?.carouselDecks,
        status: data.result?.status || 'error',
        latencyMs,
        at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      };
      setHistory((prev) => [reply, ...prev].slice(0, 12));
    } finally {
      setRunning(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    runCommand(cmdInput);
  }

  function scrollMenuCarousel(direction: 'left' | 'right') {
    const el = menuCarouselRef.current;
    if (!el) return;
    const offset = direction === 'left' ? -340 : 340;
    el.scrollBy({ left: offset, behavior: 'smooth' });
  }

  function selectCategoryFromCard(cat: CommandCategory) {
    setCategory(cat);
    setPage(1);
    tableSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function runMenuCardCommand(commandStr: string) {
    setCmdInput(commandStr);
    runCommand(commandStr);
    sandboxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const enabledCount = COMMAND_CATALOG.length - disabledSet.size;

  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-3">
        <div>
          <div className="space-y-0.5 font-mono text-xs leading-snug mb-1.5">
            <div className="text-[#34D399] font-semibold">
              BOT NAME&nbsp;&nbsp;~ {BOT_BRAND_NAME}
            </div>
            <div className="text-[#CBD5E1] font-medium">
              OWNER&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;~ {BOT_OWNER_NAME}
            </div>
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[#F1F5F9]">
            {BOT_BRAND_NAME} Command Suite
          </h1>
          <p className="text-sm text-[#8FA3B3] mt-0.5">
            {COMMAND_CATALOG.length} essential ultra-fast commands across {COMMAND_CATEGORIES.length} categories
          </p>
        </div>
        <div className="flex items-center gap-2.5 text-xs text-[#8FA3B3] tabular-nums shrink-0">
          <span className="text-[#34D399] font-medium">{enabledCount.toLocaleString()} active</span>
          <span aria-hidden="true">·</span>
          <span>{disabledSet.size} disabled</span>
          <span aria-hidden="true">·</span>
          <span>{COMMAND_CATEGORIES.length} card decks</span>
        </div>
      </div>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Layers className="w-4 h-4 text-[#34D399] shrink-0" />
            <h2 className="text-sm font-semibold text-[#F1F5F9] truncate">
              All Menu Cards ({COMMAND_CATEGORIES.length} Decks)
            </h2>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => runMenuCardCommand('.allmenu')}
              className="px-3 py-1.5 rounded-lg bg-[#0E151B] border border-[#1D2B36] hover:border-[#10B981]/60 text-xs font-medium text-[#34D399] transition-colors whitespace-nowrap cursor-pointer"
            >
              Preview .allmenu
            </button>
            <button
              type="button"
              onClick={() => scrollMenuCarousel('left')}
              aria-label="Scroll menu cards left"
              className="w-8 h-8 rounded-lg bg-[#0E151B] border border-[#1D2B36] hover:border-[#10B981]/60 text-[#CBD5E1] hover:text-[#34D399] flex items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => scrollMenuCarousel('right')}
              aria-label="Scroll menu cards right"
              className="w-8 h-8 rounded-lg bg-[#0E151B] border border-[#1D2B36] hover:border-[#10B981]/60 text-[#CBD5E1] hover:text-[#34D399] flex items-center justify-center transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div
          ref={menuCarouselRef}
          className="flex gap-4 overflow-x-auto snap-x snap-mandatory pb-2 scroll-smooth"
        >
          {COMMAND_CATEGORIES.map((cat, idx) => {
            const cmds = COMMANDS_BY_CATEGORY[cat] || [];
            const isSelected = category === cat;
            const artSrc = idx % 2 === 0 ? HERO_ART : EMBLEM_ART;
            const artKey = `cat_${idx}`;
            const key = shortCategoryKey(cat);

            return (
              <article
                key={cat}
                className={`snap-start shrink-0 w-[295px] sm:w-[312px] rounded-xl bg-[#0E151B] border overflow-hidden flex flex-col justify-between transition-colors ${
                  isSelected
                    ? 'border-[#10B981]'
                    : 'border-[#1D2B36] hover:border-[#10B981]/55'
                }`}
              >
                <div>
                  {/* Card Artwork Header */}
                  <div className="relative h-28 bg-[#070B0E] border-b border-[#1D2B36] overflow-hidden">
                    {!imgErrors[artKey] ? (
                      <img
                        src={artSrc}
                        alt={`${BOT_BRAND_NAME} ${cat} card`}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setImgErrors((prev) => ({ ...prev, [artKey]: true }))
                        }
                        className="w-full h-full object-cover object-[center_20%] block"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-[#0B171D] via-[#070B0E] to-[#06241B]" />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-[#070B0E] via-[#070B0E]/45 to-transparent" />
                    <div className="absolute top-2.5 left-3 right-3 flex items-center justify-between text-[11px] font-mono">
                      <span className="text-[#34D399] font-semibold">
                        {String(idx + 1).padStart(2, '0')} / {COMMAND_CATEGORIES.length}
                      </span>
                      <span className="text-[#CBD5E1] tabular-nums">
                        {cmds.length} cmds
                      </span>
                    </div>
                    <div className="absolute bottom-2.5 left-3 right-3">
                      <div className="text-[11px] font-medium text-[#34D399] truncate">
                        {BOT_BRAND_NAME}
                      </div>
                      <h3 className="text-sm font-bold text-[#F1F5F9] truncate">
                        {cat}
                      </h3>
                    </div>
                  </div>

                  {/* Top Command Highlights */}
                  <div className="p-3.5 space-y-2.5">
                    <div className="grid grid-cols-2 gap-1.5">
                      {cmds.slice(0, 6).map((c) => (
                        <button
                          key={c.name}
                          type="button"
                          onClick={() => runMenuCardCommand(c.example)}
                          title={c.description}
                          className="text-left px-2 py-1 rounded bg-[#070B0E] border border-[#1D2B36]/80 hover:border-[#10B981]/50 font-mono text-[11px] text-[#CBD5E1] hover:text-[#34D399] truncate transition-colors cursor-pointer"
                        >
                          .{c.name}
                        </button>
                      ))}
                    </div>
                    {cmds.length > 6 && (
                      <div className="text-[11px] text-[#8FA3B3] tabular-nums">
                        + {(cmds.length - 6).toLocaleString()} more commands in {cat}
                      </div>
                    )}
                  </div>
                </div>

                <div className="px-3.5 pb-3.5 pt-2 border-t border-[#1D2B36]/80 space-y-2.5">
                  <div className="flex items-end justify-between gap-2 font-mono text-[10px] leading-tight">
                    <div className="min-w-0">
                      <div className="text-[#34D399] font-semibold truncate">
                        BOT NAME&nbsp;&nbsp;~ {BOT_BRAND_NAME}
                      </div>
                      <div className="text-[#8FA3B3] truncate">
                        OWNER&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;~ {BOT_OWNER_NAME}
                      </div>
                    </div>
                    <span className="font-mono text-[#34D399] shrink-0">.menu {key}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => selectCategoryFromCard(cat)}
                      className="h-8 px-2.5 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#04120C] text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
                    >
                      Open List
                    </button>
                    <button
                      type="button"
                      onClick={() => runMenuCardCommand(`.menu ${key}`)}
                      className="h-8 px-2.5 rounded-lg bg-[#131D25] border border-[#1D2B36] hover:border-[#10B981]/60 text-xs font-medium text-[#E2E8F0] hover:text-[#34D399] whitespace-nowrap cursor-pointer transition-colors"
                    >
                      WA Card
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Live Command Sandbox (with Horizontal WhatsApp Carousel Renderer) */}
      <section
        ref={sandboxRef}
        className="bg-[#0E151B] border border-[#1D2B36] rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-[#34D399]" />
            <h2 className="text-sm font-semibold text-[#F1F5F9]">
              Live Bot Command Sandbox &amp; WhatsApp Card Preview
            </h2>
          </div>
          {sessions.length > 0 && (
            <select
              aria-label="Target session for testing"
              value={selectedSessionId}
              onChange={(e) => setSelectedSessionId(e.target.value)}
              className="h-8 px-2.5 rounded-md bg-[#070B0E] border border-[#1D2B36] text-xs text-[#CBD5E1] focus:outline-none focus:border-[#10B981]"
            >
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label} ({s.settings.prefix})
                </option>
              ))}
            </select>
          )}
        </div>

        <form onSubmit={handleSubmit} className="flex gap-2">
          <input
            type="text"
            value={cmdInput}
            onChange={(e) => setCmdInput(e.target.value)}
            placeholder="Run any command e.g. .menu, .owner, .alive, .ping, .tagall, .currency 100 USD PKR"
            className="flex-1 h-10 px-3.5 rounded-lg bg-[#070B0E] border border-[#1D2B36] font-mono text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
          />
          <button
            type="submit"
            disabled={running}
            className="h-10 px-4 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-60 text-[#04120C] text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{running ? 'Running...' : 'Run Command'}</span>
          </button>
        </form>

        <div className="flex flex-wrap gap-1.5">
          {QUICK_TESTS.map((sample) => (
            <button
              key={sample}
              type="button"
              onClick={() => {
                setCmdInput(sample);
                runCommand(sample);
              }}
              className="px-2.5 py-1 rounded-md bg-[#070B0E] border border-[#1D2B36] hover:border-[#10B981]/50 font-mono text-xs text-[#CBD5E1] hover:text-[#34D399] transition-colors whitespace-nowrap cursor-pointer"
            >
              {sample}
            </button>
          ))}
        </div>

        {/* Sandbox Output Log */}
        <div className="max-h-[540px] overflow-y-auto divide-y divide-[#1D2B36]/80 border-t border-[#1D2B36] pt-2">
          {history.map((item) => (
            <div key={item.id} className="py-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-mono font-semibold text-[#34D399]">{item.input}</span>
                <div className="flex items-center gap-2 text-[#64748B] font-mono tabular-nums">
                  {typeof item.latencyMs === 'number' && (
                    <span className="text-[#34D399]">{item.latencyMs}ms</span>
                  )}
                  <span>{item.at}</span>
                </div>
              </div>

              {/* Render Horizontal WhatsApp Carousel Decks when returned */}
              {item.carouselDecks && item.carouselDecks.length > 0 ? (
                <div className="space-y-4">
                  {item.carouselDecks.map((deck, dIdx) => (
                    <div
                      key={`${item.id}_deck_${dIdx}`}
                      className="rounded-xl bg-[#070B0E] border border-[#1D2B36] p-3.5 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-[#F1F5F9]">
                          {deck.headerTitle}
                        </span>
                        <span className="text-[#8FA3B3] tabular-nums">
                          {deck.cards.length} cards · {deck.footer}
                        </span>
                      </div>

                      <div className="flex gap-3 overflow-x-auto snap-x snap-mandatory pb-2">
                        {deck.cards.map((card, cIdx) => {
                          const cardArt =
                            card.imageVariant === 'emblem' ? EMBLEM_ART : HERO_ART;
                          const errKey = `${item.id}_${dIdx}_${cIdx}`;
                          return (
                            <div
                              key={errKey}
                              className="snap-start shrink-0 w-[264px] rounded-xl bg-[#0E151B] border border-[#1D2B36] overflow-hidden flex flex-col justify-between"
                            >
                              <div>
                                <div className="relative h-24 bg-[#070B0E] border-b border-[#1D2B36]">
                                  {!imgErrors[errKey] ? (
                                    <img
                                      src={cardArt}
                                      alt={card.title}
                                      referrerPolicy="no-referrer"
                                      onError={() =>
                                        setImgErrors((prev) => ({
                                          ...prev,
                                          [errKey]: true,
                                        }))
                                      }
                                      className="w-full h-full object-cover object-[center_20%] block"
                                    />
                                  ) : (
                                    <div className="w-full h-full bg-gradient-to-br from-[#0B171D] to-[#06241B]" />
                                  )}
                                  <div className="absolute inset-0 bg-gradient-to-t from-[#070B0E]/95 via-[#070B0E]/35 to-transparent" />
                                  <div className="absolute bottom-2 left-2.5 right-2.5">
                                    <div className="text-xs font-bold text-[#F1F5F9] truncate">
                                      {card.title}
                                    </div>
                                    {card.subtitle && (
                                      <div className="text-[10px] text-[#34D399] truncate">
                                        {card.subtitle}
                                      </div>
                                    )}
                                  </div>
                                </div>
                                <pre className="p-3 whitespace-pre-wrap break-words font-sans text-[11px] text-[#CBD5E1] leading-relaxed max-h-44 overflow-y-auto">
                                  {card.body}
                                </pre>
                              </div>

                              <div className="px-3 pb-3 pt-2 border-t border-[#1D2B36]/80 space-y-2">
                                <div className="font-mono text-[10px] text-[#8FA3B3] whitespace-pre-line leading-tight">
                                  {card.footer}
                                </div>
                                <div className="flex flex-col gap-1.5">
                                  {card.buttons.map((btn, bIdx) => (
                                    <button
                                      key={`${errKey}_btn_${bIdx}`}
                                      type="button"
                                      onClick={() => {
                                        setCmdInput(btn.id);
                                        runCommand(btn.id);
                                      }}
                                      className="w-full py-1.5 px-2.5 rounded-md bg-[#131D25] border border-[#1D2B36] hover:border-[#10B981]/60 text-[11px] font-medium text-[#34D399] text-center truncate transition-colors cursor-pointer"
                                    >
                                      {btn.text}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <pre className="whitespace-pre-wrap break-words font-sans text-sm text-[#CBD5E1] leading-relaxed bg-[#070B0E] border border-[#1D2B36]/70 rounded-lg p-3.5">
                  {item.text}
                </pre>
              )}

              {item.imageDataUrl && (
                <div className="p-2 bg-white rounded-lg inline-block">
                  <img
                    src={item.imageDataUrl}
                    alt="Generated command output"
                    className="w-36 h-36 block"
                    referrerPolicy="no-referrer"
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Search & Category Filter Tabs */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={`Search ${COMMAND_CATALOG.length.toLocaleString()} commands by name, alias, or feature...`}
              className="w-full h-10 pl-10 pr-4 rounded-lg bg-[#0E151B] border border-[#1D2B36] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-[#10B981]"
            />
          </div>
          <div className="text-xs text-[#8FA3B3] tabular-nums">
            Showing {filteredCommands.length.toLocaleString()} matching commands
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => {
              setCategory('All');
              setPage(1);
            }}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
              category === 'All'
                ? 'bg-[#10B981] text-[#04120C] font-semibold'
                : 'bg-[#0E151B] border border-[#1D2B36] text-[#8FA3B3] hover:text-[#F1F5F9]'
            }`}
          >
            All ({COMMAND_CATALOG.length.toLocaleString()})
          </button>
          {COMMAND_CATEGORIES.map((cat) => {
            const count = (COMMANDS_BY_CATEGORY[cat] || []).length;
            const active = category === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setCategory(cat);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#10B981] text-[#04120C] font-semibold'
                    : 'bg-[#0E151B] border border-[#1D2B36] text-[#8FA3B3] hover:text-[#F1F5F9]'
                }`}
              >
                {cat} ({count})
              </button>
            );
          })}
        </div>
      </div>

      {/* High-Density Paginated Command Table */}
      <section
        ref={tableSectionRef}
        className="bg-[#0E151B] border border-[#1D2B36] rounded-xl overflow-hidden"
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1D2B36] text-xs text-[#8FA3B3]">
                <th className="py-3 px-5 font-medium">Command</th>
                <th className="py-3 px-4 font-medium">Category</th>
                <th className="py-3 px-4 font-medium">Description</th>
                <th className="py-3 px-4 font-medium">Example</th>
                <th className="py-3 px-5 font-medium text-right">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1D2B36]/70 text-sm">
              {pagedCommands.map((cmd) => {
                const isDisabled = disabledSet.has(cmd.name);
                return (
                  <tr
                    key={cmd.name}
                    className={`hover:bg-[#131D25] transition-colors ${
                      isDisabled ? 'opacity-50' : ''
                    }`}
                  >
                    <td className="py-2.5 px-5 font-mono text-xs font-semibold text-[#F1F5F9] whitespace-nowrap">
                      .{cmd.name}
                      {cmd.groupOnly && (
                        <span className="ml-2 font-sans font-normal text-[#64748B]">· Group</span>
                      )}
                      {cmd.ownerOnly && (
                        <span className="ml-2 font-sans font-normal text-[#64748B]">· Owner</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-[#8FA3B3] whitespace-nowrap">
                      {cmd.category}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-[#CBD5E1]">{cmd.description}</td>
                    <td className="py-2.5 px-4 font-mono text-xs text-[#8FA3B3] whitespace-nowrap">
                      {cmd.example}
                    </td>
                    <td className="py-2.5 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => runMenuCardCommand(cmd.example)}
                          className="text-xs font-medium text-[#34D399] hover:underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Play className="w-3 h-3" />
                          <span>Test</span>
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => onToggleCommand(cmd.name, !isDisabled)}
                            className="text-xs font-medium text-[#8FA3B3] hover:text-[#F1F5F9] cursor-pointer"
                          >
                            {isDisabled ? 'Enable' : 'Disable'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {filteredCommands.length === 0 ? (
          <div className="py-10 text-center text-sm text-[#8FA3B3]">
            No commands matched “{search}”.
          </div>
        ) : (
          totalPages > 1 && (
            <div className="px-5 py-3 border-t border-[#1D2B36] flex items-center justify-between gap-4 text-xs text-[#8FA3B3] tabular-nums">
              <span>
                Page {safePage} of {totalPages} · {(safePage - 1) * PAGE_SIZE + 1}–
                {Math.min(safePage * PAGE_SIZE, filteredCommands.length)} of{' '}
                {filteredCommands.length.toLocaleString()}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-md bg-[#070B0E] border border-[#1D2B36] hover:border-[#10B981]/50 disabled:opacity-40 text-[#E2E8F0] whitespace-nowrap cursor-pointer"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-3 py-1.5 rounded-md bg-[#070B0E] border border-[#1D2B36] hover:border-[#10B981]/50 disabled:opacity-40 text-[#E2E8F0] whitespace-nowrap cursor-pointer"
                >
                  Next
                </button>
              </div>
            </div>
          )
        )}
      </section>
    </div>
  );
}
