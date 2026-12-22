import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readTextFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { listen } from "@tauri-apps/api/event";
import {
  FileText,
  Plus,
  Search,
  Settings,
  Maximize2,
  Minus,
  X,
  FolderOpen,
  Save,
  Trash2,
  Bold,
  Italic,
  List,
  Heading,
  Code,
  ChevronRight,
  Check,
  Loader2,
  AlertCircle,
  Strikethrough,
  ListOrdered,
  Quote
} from "lucide-react";
import {
  markdownToHtml,
  htmlToMarkdown,
  escapeHtml,
  findTextRange,
  countTextMatches
} from "./editor";

interface Note {
  id: string;
  title: string;
  content: string; // Markdown source
  updatedAt: number;
  filePath?: string;
  unsaved?: boolean;
}

type SaveStatus = "saved" | "saving" | "unsaved" | "draft" | "error";

const EMPTY_FORMATS = {
  bold: false,
  italic: false,
  strike: false,
  heading: false,
  bullet: false,
  ordered: false,
  quote: false,
  code: false
};

// Older notes stored the title only as a leading Markdown heading.
function migrateNote(note: Note): Note {
  const firstNewline = note.content.indexOf("\n");
  const firstLine = firstNewline === -1 ? note.content : note.content.slice(0, firstNewline);
  const heading = firstLine.match(/^#\s+(.+)$/);
  if (heading) {
    return {
      ...note,
      title: heading[1].trim(),
      content: firstNewline === -1 ? "" : note.content.slice(firstNewline + 1).replace(/^\n+/, "")
    };
  }
  return note;
}

function composeFileContent(title: string, body: string): string {
  return title.trim() ? `# ${title.trim()}\n\n${body}` : body;
}

function splitMarkdownFile(raw: string, fallbackTitle: string): { title: string; body: string } {
  const normalized = raw.replace(/\r\n?/g, "\n");
  const firstNewline = normalized.indexOf("\n");
  const firstLine = firstNewline === -1 ? normalized : normalized.slice(0, firstNewline);
  const heading = firstLine.match(/^#\s+(.+)$/);
  if (heading) {
    return {
      title: heading[1].trim(),
      body: firstNewline === -1 ? "" : normalized.slice(firstNewline + 1).replace(/^\n+/, "")
    };
  }
  return { title: fallbackTitle, body: raw };
}

export default function App() {
  const [notes, setNotes] = useState<Note[]>(() => {
    try {
      const saved = localStorage.getItem("no73s_notes");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed.map(migrateNote);
      }
    } catch (e) {
      console.error(e);
    }
    return [
      {
        id: "1",
        title: "Welcome to NO73S",
        content:
          "A lightning-fast, glassmorphic native notepad for macOS and Windows.\n\n- Press Cmd/Ctrl + N for a new note\n- Press Cmd/Ctrl + O to open a file\n- Press Cmd/Ctrl + S to save\n- Toggle Focus Mode for distraction-free writing\n- Enjoy the heavy frosted glass backdrop!",
        updatedAt: Date.now(),
        unsaved: false
      }
    ];
  });

  const [activeNoteId, setActiveNoteId] = useState<string>(notes[0]?.id || "1");
  const [searchQuery, setSearchQuery] = useState("");
  const [focusMode, setFocusMode] = useState<boolean>(() => localStorage.getItem("no73s_focus") === "true");
  const [toolbarExpanded, setToolbarExpanded] = useState<boolean>(
    () => localStorage.getItem("no73s_tools") === "true"
  );
  const tintMode = "dark";
  const [opacityLevel, setOpacityLevel] = useState<number>(() => {
    const saved = localStorage.getItem("no73s_opacity");
    return saved ? Number(saved) : 85;
  });
  const opacityStyle = `rgba(0, 0, 0, ${opacityLevel / 100})`;
  const [fontSize, setFontSize] = useState<number>(() => {
    const saved = localStorage.getItem("no73s_fontsize");
    return saved ? Number(saved) : 14;
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findIndex, setFindIndex] = useState(-1);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [activeFormats, setActiveFormats] = useState(EMPTY_FORMATS);

  const appWindow = getCurrentWebviewWindow();
  const editorRef = useRef<HTMLDivElement>(null);
  const savedRangeRef = useRef<Range | null>(null);
  const autoSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingAutoSave = useRef<{ id: string; title: string; content: string; filePath?: string } | null>(null);

  const activeNote = notes.find((n) => n.id === activeNoteId) || notes[0];

  // Persistence of notes & preferences
  useEffect(() => {
    try {
      localStorage.setItem("no73s_notes", JSON.stringify(notes));
    } catch (e) {
      console.error(e);
    }
  }, [notes]);

  useEffect(() => { localStorage.setItem("no73s_opacity", String(opacityLevel)); }, [opacityLevel]);
  useEffect(() => { localStorage.setItem("no73s_fontsize", String(fontSize)); }, [fontSize]);
  useEffect(() => { localStorage.setItem("no73s_tools", String(toolbarExpanded)); }, [toolbarExpanded]);
  useEffect(() => { localStorage.setItem("no73s_focus", String(focusMode)); }, [focusMode]);

  // --- Auto-save ---
  const performAutoSave = async () => {
    if (autoSaveTimer.current) {
      clearTimeout(autoSaveTimer.current);
      autoSaveTimer.current = null;
    }
    const pending = pendingAutoSave.current;
    if (!pending) return;
    pendingAutoSave.current = null;

    try {
      setSaveStatus("saving");
      if (pending.filePath) await writeTextFile(pending.filePath, composeFileContent(pending.title, pending.content));
      setNotes((prev) =>
        prev.map((n) =>
          n.id === pending.id ? { ...n, unsaved: false, updatedAt: Date.now() } : n
        )
      );
      setSaveStatus(pending.filePath ? "saved" : "draft");
      setLastSavedAt(Date.now());
    } catch (err) {
      console.error("Auto-save failed:", err);
      setSaveStatus("error");
    }
  };

  const scheduleAutoSave = (note: { id: string; title: string; content: string; filePath?: string }) => {
    pendingAutoSave.current = note;
    setSaveStatus("unsaved");
    if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
    autoSaveTimer.current = setTimeout(() => { performAutoSave(); }, 800);
  };

  // --- WYSIWYG editor bridge ---
  // Render Markdown into the editor only when switching notes, never during typing
  // (so the caret/selection is never disrupted).
  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (!editor || !activeNote) return;
    editor.innerHTML = markdownToHtml(activeNote.content);
    savedRangeRef.current = null;
    setFindIndex(-1);
    setActiveFormats(EMPTY_FORMATS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeNoteId]);

  const computeActiveFormats = () => {
    const editor = editorRef.current;
    const sel = window.getSelection();
    if (!editor || !sel || sel.rangeCount === 0 || !editor.contains(sel.anchorNode)) {
      setActiveFormats(EMPTY_FORMATS);
      return;
    }
    const anchor = sel.anchorNode;
    if (!anchor) {
      setActiveFormats(EMPTY_FORMATS);
      return;
    }
    const query = (cmd: string) => {
      try { return document.queryCommandState(cmd); } catch { return false; }
    };
    let block: HTMLElement | null = anchor.nodeType === Node.ELEMENT_NODE
      ? (anchor as HTMLElement)
      : anchor.parentElement;
    while (block && block !== editor && !/^(H[1-6]|BLOCKQUOTE|UL|OL|LI|DIV|P)$/.test(block.tagName)) {
      block = block.parentElement;
    }
    const tag = block && block !== editor ? block.tagName.toLowerCase() : "";
    setActiveFormats({
      bold: query("bold"),
      italic: query("italic"),
      strike: query("strikeThrough"),
      heading: /^h[1-6]$/.test(tag),
      bullet: query("insertUnorderedList") || !!block?.closest("ul"),
      ordered: query("insertOrderedList") || !!block?.closest("ol"),
      quote: tag === "blockquote" || !!block?.closest("blockquote"),
      code: !!block?.closest("code") || (anchor.parentElement?.tagName.toLowerCase() === "code")
    });
  };

  useEffect(() => {
    const onSelectionChange = () => {
      const editor = editorRef.current;
      const sel = window.getSelection();
      if (!editor || !sel || sel.rangeCount === 0) return;
      if (!editor.contains(sel.anchorNode)) return;
      savedRangeRef.current = sel.getRangeAt(0).cloneRange();
      computeActiveFormats();
    };
    document.addEventListener("selectionchange", onSelectionChange);
    return () => document.removeEventListener("selectionchange", onSelectionChange);
  }, []);

  const restoreSelection = () => {
    const editor = editorRef.current;
    const saved = savedRangeRef.current;
    if (!editor) return;
    editor.focus();
    if (saved && editor.contains(saved.startContainer) && editor.contains(saved.endContainer)) {
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(saved.cloneRange());
    }
  };

  // Called after typing or formatting: serialize editor HTML -> Markdown source -> notes & auto-save
  const syncEditorContent = () => {
    const editor = editorRef.current;
    if (!editor || !activeNote) return;
    const content = htmlToMarkdown(editor);
    if (content === activeNote.content) return;
    setNotes((prev) =>
      prev.map((n) =>
        n.id === activeNoteId ? { ...n, content, updatedAt: Date.now(), unsaved: true } : n
      )
    );
    scheduleAutoSave({ id: activeNoteId, title: activeNote.title, content, filePath: activeNote.filePath });
  };

  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const title = e.target.value;
    setNotes((prev) =>
      prev.map((n) =>
        n.id === activeNoteId ? { ...n, title, updatedAt: Date.now(), unsaved: true } : n
      )
    );
    scheduleAutoSave({ id: activeNoteId, title, content: activeNote?.content || "", filePath: activeNote?.filePath });
  };

  const execFormat = (cmd: string, value?: string) => {
    restoreSelection();
    document.execCommand(cmd, false, value);
    syncEditorContent();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && editorRef.current?.contains(sel.anchorNode)) {
      savedRangeRef.current = sel.getRangeAt(0).cloneRange();
    }
    computeActiveFormats();
  };

  const toggleBlockFormat = (tag: "h1" | "blockquote") => {
    restoreSelection();
    const sel = window.getSelection();
    let node: Node | null = sel?.anchorNode || null;
    const editor = editorRef.current;
    if (!editor) return;
    let el = node?.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node?.parentElement || null;
    while (el && el !== editor && !/^(H[1-6]|BLOCKQUOTE|DIV|P|LI|UL|OL)$/.test(el.tagName)) {
      el = el.parentElement;
    }
    // formatBlock on a list item can wrap the entire <ul>/<ol> in the heading;
    // replace just the current <li> instead.
    const li = el?.closest("li");
    if (li && editor.contains(li)) {
      const replacement = document.createElement(tag);
      while (li.firstChild) replacement.appendChild(li.firstChild);
      const list = li.parentNode as HTMLElement | null;
      list?.replaceChild(replacement, li);
      if (list && /^(UL|OL)$/.test(list.tagName) && list.children.length === 0) list.remove();
      const range = document.createRange();
      range.selectNodeContents(replacement);
      range.collapse(false);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      savedRangeRef.current = range.cloneRange();
    } else {
      const isSame = el?.tagName.toLowerCase() === tag;
      // WebKit/WKWebView expects angle-bracket tag names for formatBlock.
      document.execCommand("formatBlock", false, isSame ? "<div>" : `<${tag}>`);
    }
    syncEditorContent();
    computeActiveFormats();
  };

  const toggleInlineCode = () => {
    const editor = editorRef.current;
    if (!editor) return;
    restoreSelection();
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    const anchor = sel.anchorNode;
    const existingCode =
      (anchor?.nodeType === Node.ELEMENT_NODE ? (anchor as HTMLElement) : anchor?.parentElement)?.closest("code");

    if (existingCode && editor.contains(existingCode)) {
      // Unwrap the code element
      const parent = existingCode.parentNode;
      while (existingCode.firstChild) parent?.insertBefore(existingCode.firstChild, existingCode);
      parent?.removeChild(existingCode);
    } else {
      const selectedText = range.toString();
      if (!selectedText) return;
      document.execCommand("insertHTML", false, `<code>${escapeHtml(selectedText)}</code>`);
    }
    syncEditorContent();
    computeActiveFormats();
  };

  // --- Notes & files ---
  const createNewNote = async () => {
    await performAutoSave();
    const newNote: Note = {
      id: Date.now().toString(),
      title: "",
      content: "",
      updatedAt: Date.now(),
      unsaved: false
    };
    setNotes((prev) => [newNote, ...prev]);
    setActiveNoteId(newNote.id);
    setTimeout(() => editorRef.current?.focus(), 0);
  };

  const deleteNote = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (notes.length <= 1) {
      setNotes([{ id: Date.now().toString(), title: "", content: "", updatedAt: Date.now(), unsaved: false }]);
      setActiveNoteId(notes[0].id);
      return;
    }
    const filtered = notes.filter((n) => n.id !== id);
    setNotes(filtered);
    if (activeNoteId === id) setActiveNoteId(filtered[0].id);
  };

  const openFile = async () => {
    try {
      const selected = await open({
        multiple: false,
        filters: [{ name: "Text/Markdown", extensions: ["txt", "md"] }]
      });
      if (selected && typeof selected === "string") await importFile(selected);
    } catch (err) {
      console.error("Failed to open file:", err);
    }
  };

  const importFile = async (path: string) => {
    await performAutoSave();
    const raw = await readTextFile(path);
    const fileName = (path.split(/[/\\]/).pop() || "Imported Note").replace(/\.(txt|md)$/i, "");
    const { title, body } = splitMarkdownFile(raw, fileName);
    const newNote: Note = {
      id: Date.now().toString(),
      title,
      content: body,
      updatedAt: Date.now(),
      filePath: path,
      unsaved: false
    };
    setNotes((prev) => [newNote, ...prev]);
    setActiveNoteId(newNote.id);
  };

  const saveNote = async () => {
    if (!activeNote) return;
    try {
      let targetPath = activeNote.filePath;
      if (!targetPath) {
        const res = await save({
          filters: [{ name: "Text/Markdown", extensions: ["txt", "md"] }],
          defaultPath: `${(activeNote.title || "Untitled").replace(/[/\\?%*:|"<>]/g, "")}.md`
        });
        if (res && typeof res === "string") targetPath = res;
      }
      if (targetPath) {
        setSaveStatus("saving");
        const body = editorRef.current ? htmlToMarkdown(editorRef.current) : activeNote.content;
        const content = composeFileContent(activeNote.title, body);
        await writeTextFile(targetPath, content);
        if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
        if (pendingAutoSave.current?.id === activeNote.id) pendingAutoSave.current = null;
        setNotes((prev) =>
          prev.map((n) =>
            n.id === activeNote.id
              ? { ...n, content, filePath: targetPath, unsaved: false, updatedAt: Date.now() }
              : n
          )
        );
        setSaveStatus("saved");
        setLastSavedAt(Date.now());
      }
    } catch (err) {
      console.error("Failed to save file:", err);
      setSaveStatus("error");
    }
  };

  const saveAsNote = async () => {
    if (!activeNote) return;
    try {
      const res = await save({ filters: [{ name: "Text/Markdown", extensions: ["txt", "md"] }] });
      if (res && typeof res === "string") {
        setSaveStatus("saving");
        const body = editorRef.current ? htmlToMarkdown(editorRef.current) : activeNote.content;
        const content = composeFileContent(activeNote.title, body);
        await writeTextFile(res, content);
        if (autoSaveTimer.current) clearTimeout(autoSaveTimer.current);
        if (pendingAutoSave.current?.id === activeNote.id) pendingAutoSave.current = null;
        setNotes((prev) =>
          prev.map((n) =>
            n.id === activeNote.id
              ? { ...n, content, filePath: res, unsaved: false, updatedAt: Date.now() }
              : n
          )
        );
        setSaveStatus("saved");
        setLastSavedAt(Date.now());
      }
    } catch (err) {
      console.error("Failed to save as:", err);
      setSaveStatus("error");
    }
  };

  // Listen to open-file-path event (file associations / single instance)
  useEffect(() => {
    let active = true;
    const setup = async () => {
      const unlisten = await listen<string>("open-file-path", async (event) => {
        if (!active) return;
        try { await importFile(event.payload); } catch (err) { console.error("Error opening path from event:", err); }
      });
      if (!active) unlisten();
    };
    setup();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- Find ---
  const findCount = editorRef.current ? countTextMatches(editorRef.current, findQuery) : 0;

  const jumpToMatch = (index: number) => {
    const editor = editorRef.current;
    if (!editor || findCount === 0) return;
    const next = (index + findCount) % findCount;
    const range = findTextRange(editor, findQuery, next);
    if (!range) return;
    setFindIndex(next);
    editor.focus();
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    savedRangeRef.current = range.cloneRange();
  };

  useEffect(() => { setFindIndex(-1); }, [findQuery, activeNoteId]);

  // --- Global keyboard shortcuts ---
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isCmdOrCtrl = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      if (isCmdOrCtrl && key === "n") {
        e.preventDefault();
        createNewNote();
      } else if (isCmdOrCtrl && key === "o") {
        e.preventDefault();
        openFile();
      } else if (isCmdOrCtrl && key === "s" && e.shiftKey) {
        e.preventDefault();
        saveAsNote();
      } else if (isCmdOrCtrl && key === "s") {
        e.preventDefault();
        saveNote();
      } else if (isCmdOrCtrl && key === "f") {
        e.preventDefault();
        setFindOpen((prev) => !prev);
      } else if (isCmdOrCtrl && key === "d") {
        e.preventDefault();
        setFocusMode((prev) => !prev);
      } else if (isCmdOrCtrl && key === "b") {
        e.preventDefault();
        execFormat("bold");
      } else if (isCmdOrCtrl && key === "i") {
        e.preventDefault();
        execFormat("italic");
      } else if (isCmdOrCtrl && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        setFontSize((s) => Math.min(24, s + 1));
      } else if (isCmdOrCtrl && e.key === "-") {
        e.preventDefault();
        setFontSize((s) => Math.max(10, s - 1));
      } else if (e.key === "Escape") {
        if (findOpen) setFindOpen(false);
        else if (settingsOpen) setSettingsOpen(false);
        else if (toolbarExpanded) setToolbarExpanded(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  const filteredNotes = notes.filter(
    (n) =>
      n.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      n.content.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const plainText = activeNote?.content || "";
  const wordCount = plainText.trim() ? plainText.trim().split(/\s+/).filter(Boolean).length : 0;
  const charCount = plainText.length;
  const lineCount = plainText ? plainText.split("\n").length : 0;

  const textStyle = "text-slate-100";
  const borderStyle = "border-white/10";
  const sidebarBg = "bg-black/30";
  const cardHover = "hover:bg-black/5";
  const activeCard = "bg-black/10 shadow-sm";

  const toolItems: Array<
    | { divider: true }
    | { icon: React.ComponentType<{ className?: string }>; label: string; action: () => void; active?: boolean }
  > = [
    { icon: Bold, label: "Bold (⌘B)", action: () => execFormat("bold"), active: activeFormats.bold },
    { icon: Italic, label: "Italic (⌘I)", action: () => execFormat("italic"), active: activeFormats.italic },
    { icon: Strikethrough, label: "Strikethrough", action: () => execFormat("strikeThrough"), active: activeFormats.strike },
    { icon: Heading, label: "Heading", action: () => toggleBlockFormat("h1"), active: activeFormats.heading },
    { icon: List, label: "Bullet List", action: () => execFormat("insertUnorderedList"), active: activeFormats.bullet },
    { icon: ListOrdered, label: "Numbered List", action: () => execFormat("insertOrderedList"), active: activeFormats.ordered },
    { icon: Quote, label: "Blockquote", action: () => toggleBlockFormat("blockquote"), active: activeFormats.quote },
    { icon: Code, label: "Inline Code", action: toggleInlineCode, active: activeFormats.code },
    { divider: true },
    { divider: true },
    { icon: Minus, label: `Decrease Text Size (${fontSize}px)`, action: () => setFontSize((s) => Math.max(10, s - 1)) },
    { icon: Plus, label: `Increase Text Size (${fontSize}px)`, action: () => setFontSize((s) => Math.min(24, s + 1)) },
    { divider: true },
    { icon: Search, label: "Find in Note (⌘F)", action: () => setFindOpen(true), active: findOpen }
  ];

  return (
    <div className="flex flex-col h-screen w-screen p-2 overflow-hidden">
      <div
        className={`flex flex-col flex-1 min-h-0 overflow-hidden rounded-[28px] border ${borderStyle} no73s-glass-card transition-all duration-700 no73s-ease`}

        style={{ backgroundColor: opacityStyle }}
      >
      {/* Custom Frameless Title Bar */}
      <div
        data-tauri-drag-region
        onMouseDown={async (e) => {
          if (e.button !== 0) return;
          const target = e.target as HTMLElement;
          if (target.closest("button, .no-drag")) return;
          try { await appWindow.startDragging(); } catch (err) { console.error("Drag error:", err); }
        }}
        className={`relative flex items-center h-12 px-5 border-b ${borderStyle} ${
          tintMode === "dark" ? "bg-black/25" : "bg-black/25"
        } select-none shrink-0 cursor-grab active:cursor-grabbing transition-colors duration-700 no73s-ease`}
      >
        <div className="flex items-center gap-4 no-drag">
          <div className="group/lights flex items-center gap-2">
            <button onClick={() => appWindow.close()} className="w-4 h-4 rounded-full bg-red-500/90 hover:bg-red-500 transition-all duration-500 no73s-ease hover:scale-110 flex items-center justify-center" title="Close">
              <X className="w-3 h-3 opacity-0 group-hover/lights:opacity-100 transition-opacity duration-500 text-red-950" />
            </button>
            <button onClick={() => appWindow.minimize()} className="w-4 h-4 rounded-full bg-yellow-500/90 hover:bg-yellow-500 transition-all duration-500 no73s-ease hover:scale-110 flex items-center justify-center" title="Minimize">
              <Minus className="w-3 h-3 opacity-0 group-hover/lights:opacity-100 transition-opacity duration-500 text-yellow-950" />
            </button>
            <button onClick={() => appWindow.toggleMaximize()} className="w-4 h-4 rounded-full bg-green-500/90 hover:bg-green-500 transition-all duration-500 no73s-ease hover:scale-110 flex items-center justify-center" title="Maximize">
              <Maximize2 className="w-3 h-3 opacity-0 group-hover/lights:opacity-100 transition-opacity duration-500 text-green-950" />
            </button>
          </div>
          <span className={`text-[11px] font-semibold tracking-[0.18em] uppercase opacity-60 ${textStyle}`}>NO73S</span>
        </div>

        <div className={`pointer-events-none absolute left-1/2 -translate-x-1/2 max-w-[38%] text-xs font-medium truncate opacity-80 ${textStyle}`}>
          <span key={activeNote?.title || "Untitled Note"} className="inline-block no73s-appear">
            {activeNote?.title || "Untitled Note"}
            {activeNote?.unsaved && <span className="text-amber-400 ml-1.5 font-bold">●</span>}
          </span>
        </div>

        <div className="flex items-center gap-1 no-drag">
          <button onClick={() => setSettingsOpen((prev) => !prev)} className={`p-2 rounded-full transition-all duration-500 no73s-ease hover:scale-105 ${cardHover} ${textStyle}`} title="Settings">
            <Settings className="w-3.5 h-3.5" />
          </button>
        </div>
        </div>
      {/* Main Workspace */}
      <div className="flex flex-1 min-h-0 gap-2 p-2">
        {/* Collapsible Left Sidebar */}
        <div
          className={`${
            focusMode ? "w-0 opacity-0 blur-md scale-[0.97]" : "w-72 opacity-100 blur-0 scale-100"
          } transition-all duration-700 no73s-ease flex flex-col shrink-0 overflow-hidden rounded-[22px] border ${borderStyle} ${sidebarBg} backdrop-blur-2xl`}
        >
          <div className="w-72 flex flex-col flex-1 min-h-0 p-3">
            <div className="flex items-center justify-between mb-3 h-8 px-1">
              <h1 className={`text-sm font-bold tracking-tight ${textStyle} flex items-center gap-2`}>
                <span className="w-6 h-6 rounded-full bg-cyan-500/20 flex items-center justify-center">
                  <FileText className="w-3.5 h-3.5 text-cyan-300" />
                </span>
                NO73S
              </h1>
              <div className="flex items-center gap-1">
                <button onClick={openFile} className={`p-2 rounded-full transition-all duration-500 no73s-ease hover:scale-105 ${cardHover} ${textStyle}`} title="Open File (Cmd+O)">
                  <FolderOpen className="w-4 h-4" />
                </button>
                <button onClick={createNewNote} className="p-2 rounded-full bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 transition-all duration-500 no73s-ease hover:scale-105 hover:shadow-[0_0_18px_rgba(34,211,238,0.25)]" title="New Note (Cmd+N)">
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="relative mb-3">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 opacity-50" />
              <input
                type="text"
                placeholder="Search notes..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className={`w-full h-9 pl-9 pr-4 text-xs rounded-full border ${borderStyle} bg-black/10 ${textStyle} placeholder-current placeholder-opacity-40 focus:outline-none focus:ring-1 focus:ring-cyan-500/60 transition-all duration-500 no73s-ease`}
              />
            </div>

            <div className="flex-1 overflow-y-auto space-y-1.5 pr-0.5">
              {filteredNotes.map((note) => {
                const isActive = note.id === activeNoteId;
                return (
                  <div
                    key={note.id}
                    onClick={async () => { await performAutoSave(); setActiveNoteId(note.id); }}
                    className={`group flex items-center justify-between px-3.5 py-2.5 rounded-2xl cursor-pointer border transition-all duration-500 no73s-ease ${
                      isActive
                        ? `${activeCard} ${tintMode === "dark" ? "border-cyan-400/20 shadow-[0_0_20px_rgba(34,211,238,0.08)]" : "border-cyan-500/25"}`
                        : `border-transparent ${cardHover}`
                    }`}
                  >
                    <div className="flex flex-col truncate pr-2 min-w-0">
                      <span className={`text-xs font-semibold truncate ${textStyle}`}>{note.title || "Untitled"}</span>
                      <span className={`text-[10px] opacity-50 truncate mt-0.5 ${textStyle}`}>
                        {note.content.replace(/[#*`>\-]/g, "").slice(0, 40) || "Empty note..."}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity duration-500 shrink-0">
                      {note.unsaved && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 no73s-soft-dot" />}
                      <button onClick={(e) => deleteNote(note.id, e)} className="p-1.5 rounded-full hover:bg-red-500/15 hover:text-red-400 transition-all duration-500 no73s-ease" title="Delete note">
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
              {filteredNotes.length === 0 && (
                <div className={`text-center py-6 text-xs opacity-50 ${textStyle}`}>No notes found</div>
              )}
            </div>
          </div>
        </div>

        {/* Editor Area */}
        <div className={`flex-1 min-w-0 flex flex-col overflow-hidden rounded-[22px] border ${borderStyle} "bg-black/[0.02]" transition-all duration-700 no73s-ease`}>
          <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 shrink-0">
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => setFocusMode((prev) => !prev)}
                className={`h-8 px-3.5 text-xs font-medium rounded-full transition-all duration-500 no73s-ease border ${
                  focusMode ? "bg-cyan-500/20 text-cyan-300 border-cyan-500/30 shadow-[0_0_18px_rgba(34,211,238,0.15)]" : `${borderStyle} ${cardHover}`
                } ${textStyle} shrink-0 hover:scale-[1.03]`}
                title="Toggle Focus Mode (Cmd+D)"
              >
                {focusMode ? "Exit Focus" : "Focus"}
              </button>

              <span
                className={`flex items-center gap-1.5 h-8 px-3 rounded-full text-[10px] font-medium border transition-all duration-700 no73s-ease shrink-0 ${
                  saveStatus === "error"
                    ? "bg-red-500/15 text-red-300 border-red-500/25"
                    : saveStatus === "saving"
                      ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/25"
                      : saveStatus === "unsaved"
                        ? "bg-amber-500/15 text-amber-300 border-amber-500/25"
                        : "bg-emerald-500/10 text-emerald-300 border-emerald-500/20"
                }`}
                title={saveStatus === "saved" ? `Auto-saved to ${activeNote?.filePath}` : "Auto-save status"}
              >
                {saveStatus === "saving" && <Loader2 className="w-2.5 h-2.5 animate-spin" />}
                {saveStatus === "unsaved" && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 no73s-soft-dot" />}
                {saveStatus === "error" && <AlertCircle className="w-2.5 h-2.5" />}
                {(saveStatus === "saved" || saveStatus === "draft") && <Check className="w-2.5 h-2.5" />}
                <span className="hidden min-[1000px]:inline">
                  {saveStatus === "saving"
                    ? "Saving..."
                    : saveStatus === "unsaved"
                      ? "Unsaved"
                      : saveStatus === "error"
                        ? "Save failed"
                        : saveStatus === "draft"
                          ? "Draft saved"
                          : "Saved"}
                </span>
                {lastSavedAt && (saveStatus === "saved" || saveStatus === "draft") && (
                  <span className="opacity-60 hidden min-[1150px]:inline">
                    · {new Date(lastSavedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                )}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div
                className={`relative h-9 rounded-full border ${borderStyle} ${sidebarBg} backdrop-blur-2xl overflow-hidden transition-all duration-700 no73s-ease ${
                  toolbarExpanded
                    ? `w-[408px] shadow-[0_8px_30px_rgba(0,0,0,0.18)] ring-1 ${tintMode === "dark" ? "ring-white/10" : "ring-black/10"}`
                    : "w-[80px] shadow-sm"
                }`}
              >
                <button
                  onPointerDown={(e) => e.preventDefault()}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setToolbarExpanded((prev) => !prev)}
                  className={`absolute left-0 top-0 h-full flex items-center justify-center transition-all duration-700 no73s-ease ${textStyle} hover:bg-white/10 ${
                    toolbarExpanded ? "w-9" : "w-[80px] gap-1.5"
                  }`}
                  title={toolbarExpanded ? "Collapse Tools" : "Expand Tools"}
                >
                  <span className="relative flex items-center justify-center w-4 h-4 shrink-0">
                    <span
                      className={`absolute text-xs tracking-[0.15em] leading-none transition-all duration-700 no73s-ease ${
                        toolbarExpanded ? "opacity-0 scale-50 -rotate-90 blur-sm" : "opacity-80 scale-100 rotate-0 blur-0"
                      }`}
                    >•••</span>
                    <ChevronRight
                      className={`absolute w-4 h-4 transition-all duration-700 no73s-ease ${
                        toolbarExpanded ? "opacity-95 scale-100 rotate-0 blur-0" : "opacity-0 scale-50 rotate-90 blur-sm"
                      }`}
                    />
                  </span>
                  <span
                    className={`text-[11px] font-medium whitespace-nowrap transition-all duration-700 no73s-ease ${
                      toolbarExpanded ? "opacity-0 -translate-x-3 w-0 blur-sm" : "opacity-75 translate-x-0 w-auto blur-0"
                    }`}
                  >Tools</span>
                </button>

                <span
                  className={`absolute left-[36px] top-1/2 -translate-y-1/2 w-px h-4 transition-all duration-700 no73s-ease ${
                    toolbarExpanded ? "opacity-100 delay-150" : "opacity-0 blur-sm"
                  } "bg-black/15"`}
                />

                <div className="absolute left-[42px] top-0 h-full flex items-center gap-0.5">
                  {(() => {
                    let idx = 0;
                    return toolItems.map((item, i) => {
                      if ("divider" in item) {
                        return (
                          <span
                            key={`div-${i}`}
                            className={`w-px h-4 mx-1 shrink-0 transition-all duration-700 no73s-ease ${
                              toolbarExpanded ? "opacity-100 delay-200" : "opacity-0 blur-sm"
                            } "bg-black/15"`}
                          />
                        );
                      }
                      const { icon: Icon, label, action, active } = item;
                      const order = idx++;
                      return (
                        <button
                          key={label}
                          onPointerDown={(e) => e.preventDefault()}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={action}
                          title={label}
                          aria-label={label}
                          style={{
                            transitionDelay: toolbarExpanded ? `${120 + order * 28}ms` : `${(11 - order) * 14}ms`
                          }}
                          className={`p-1.5 rounded-full transition-all duration-700 no73s-ease shrink-0 ${
                            active
                              ? "bg-cyan-500/25 text-cyan-300 shadow-[0_0_14px_rgba(34,211,238,0.2)]"
                              : `${textStyle} hover:bg-white/15`
                          } active:scale-90 ${
                            toolbarExpanded
                              ? "opacity-100 scale-100 translate-x-0 blur-0"
                              : "opacity-0 scale-50 -translate-x-2 blur-sm pointer-events-none"
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                        </button>
                      );
                    });
                  })()}
                </div>
              </div>

              <button
                onClick={saveNote}
                className="h-9 flex items-center gap-1.5 px-4 rounded-full bg-cyan-500 hover:bg-cyan-400 text-white text-xs font-medium shadow-[0_4px_20px_rgba(34,211,238,0.25)] hover:shadow-[0_6px_26px_rgba(34,211,238,0.4)] transition-all duration-500 no73s-ease hover:scale-[1.03] active:scale-95"
                title="Save (Cmd+S)"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save</span>
              </button>
            </div>
          </div>

          {findOpen && (
            <div className="px-5 pb-2 shrink-0">
              <div className={`flex items-center gap-3 h-10 px-4 rounded-2xl border ${borderStyle} ${sidebarBg} backdrop-blur-2xl no73s-morph`}>
                <Search className="w-3.5 h-3.5 opacity-60 shrink-0" />
                <input
                  type="text"
                  placeholder="Find in note..."
                  value={findQuery}
                  onChange={(e) => setFindQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      jumpToMatch(e.shiftKey ? findIndex - 1 : findIndex + 1);
                    } else if (e.key === "Escape") {
                      setFindOpen(false);
                    }
                  }}
                  className={`flex-1 bg-transparent border-none text-xs ${textStyle} focus:outline-none`}
                  autoFocus
                />
                <span className={`text-[10px] opacity-60 ${textStyle}`}>
                  {findQuery ? `${findIndex + 1} / ${findCount}` : ""}
                </span>
                <button onClick={() => jumpToMatch(findIndex - 1)} disabled={findCount === 0} className="p-1.5 rounded-full opacity-60 hover:opacity-100 hover:bg-white/10 disabled:opacity-25 transition-all duration-500 no73s-ease" title="Previous match (Shift+Enter)">
                  <ChevronRight className="w-3.5 h-3.5 rotate-180" />
                </button>
                <button onClick={() => jumpToMatch(findIndex + 1)} disabled={findCount === 0} className="p-1.5 rounded-full opacity-60 hover:opacity-100 hover:bg-white/10 disabled:opacity-25 transition-all duration-500 no73s-ease" title="Next match (Enter)">
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button onClick={() => setFindOpen(false)} className="p-1.5 rounded-full opacity-60 hover:opacity-100 hover:bg-white/10 transition-all duration-500 no73s-ease" title="Close Find">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Rounded Title + Editor Card */}
          <div className="flex-1 min-h-0 flex flex-col px-3 pb-2">
            <div className={`flex-1 min-h-0 flex flex-col overflow-hidden rounded-[18px] border ${borderStyle} ${tintMode === "dark" ? "bg-black/15" : "bg-white/25"} transition-all duration-700 no73s-ease`}>
              <div className={`px-6 pt-5 pb-3 border-b shrink-0 ${tintMode === "dark" ? "border-white/[0.06]" : "border-black/[0.06]"}`}>
                <input
                  type="text"
                  value={activeNote?.title || ""}
                  onChange={handleTitleChange}
                  placeholder="Untitled Note"
                  aria-label="Note Title"
                  className={`w-full bg-transparent border-none outline-none text-2xl font-bold tracking-tight ${textStyle} placeholder-current placeholder-opacity-25`}
                />
              </div>

              <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
                <div
                  ref={editorRef}
                  contentEditable
                  suppressContentEditableWarning
                  spellCheck={false}
                  data-placeholder="Start typing your note here..."
                  onInput={syncEditorContent}
                  onKeyUp={computeActiveFormats}
                  onMouseUp={computeActiveFormats}
                  className={`no73s-editor w-full h-full px-6 pt-4 pb-6 ${textStyle}`}
                  style={{ fontSize: `${fontSize}px` }}
                />
              </div>
            </div>
          </div>

          <div className={`flex items-center justify-between gap-4 mx-3 mb-3 px-4 h-8 rounded-full text-[11px] opacity-60 border ${borderStyle} ${tintMode === "dark" ? "bg-black/15" : "bg-white/25"} ${textStyle} shrink-0 transition-all duration-700 no73s-ease`}>
            <div className="flex items-center gap-4 min-w-0">
              <span className="flex items-center gap-1.5 shrink-0">
                <span className={`w-1.5 h-1.5 rounded-full ${saveStatus === "error" ? "bg-red-400" : "bg-emerald-400"} no73s-soft-dot`} />
                Auto-save On
              </span>
              <span className="truncate">{activeNote?.filePath}</span>
            </div>
            <div className="flex items-center gap-4 shrink-0">
              <span>Lines: {lineCount}</span>
              <span>Words: {wordCount}</span>
              <span>Chars: {charCount}</span>
            </div>
          </div>
        </div>
      </div>

      {settingsOpen && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-black/35 backdrop-blur-xl transition-all duration-700 no73s-ease">
          <div className={`w-80 p-5 rounded-[26px] border ${borderStyle} ${tintMode === "dark" ? "bg-[#141418]/90" : "bg-white/85"} shadow-2xl backdrop-blur-2xl no73s-morph`}>
            <div className="flex items-center justify-between mb-4">
              <h3 className={`text-sm font-bold tracking-tight ${textStyle}`}>NO73S Preferences</h3>
              <button onClick={() => setSettingsOpen(false)} className={`p-2 rounded-full ${cardHover} ${textStyle} transition-all duration-500 no73s-ease hover:scale-105`}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div className={`p-3.5 rounded-2xl border ${borderStyle} ${tintMode === "dark" ? "bg-white/[0.04]" : "bg-black/[0.03]"}`}>
                <label className={`block text-xs font-medium mb-3 opacity-80 ${textStyle}`}>
                  Frosted Glass Opacity: {opacityLevel}%
                </label>
                <input
                  type="range"
                  min="40"
                  max="100"
                  value={opacityLevel}
                  onChange={(e) => setOpacityLevel(Number(e.target.value))}
                  className="no73s-slider w-full cursor-pointer"
                />
              </div>
              <div className={`flex items-center justify-between p-3.5 rounded-2xl border ${borderStyle} ${tintMode === "dark" ? "bg-white/[0.04]" : "bg-black/[0.03]"}`}>
                <span className={`text-xs ${textStyle}`}>Opacity</span>
              </div>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
