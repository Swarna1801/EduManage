import React, { useEffect, useRef, useState } from "react";
import { Bot, LoaderCircle, RotateCcw, Send, Sparkles, X } from "lucide-react";
import { Button } from "../ui/button";

export default function AIChatPanel({ chat, students, studentsLoading, studentsError, role }) {
  const [draft, setDraft] = useState("");
  const messagesEndRef = useRef(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [chat.messages, chat.sending]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === "Escape") chat.setIsOpen(false);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [chat.setIsOpen]);

  const handleSend = async (event) => {
    event.preventDefault();
    if (chat.sending || !draft.trim()) return;

    const sent = await chat.sendMessage(draft);
    if (sent) setDraft("");
  };

  const handleInputKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  };

  return (
    <section
      role="dialog"
      aria-modal="true"
      aria-labelledby="ai-chat-title"
      className="fixed inset-0 z-[60] flex flex-col overflow-hidden bg-white shadow-2xl sm:inset-auto sm:bottom-5 sm:right-5 sm:h-[min(42rem,calc(100vh-7rem))] sm:w-[min(25rem,calc(100vw-2.5rem))] sm:rounded-2xl sm:border sm:border-slate-200"
    >
      <header className="flex items-center justify-between gap-3 bg-slate-950 px-4 py-4 text-white sm:rounded-t-2xl">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-blue-500/20 text-blue-200">
            <Sparkles size={20} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h2 id="ai-chat-title" className="truncate text-sm font-bold">EduManage AI Assistant</h2>
            <p className="mt-0.5 text-xs text-slate-300">Ask about your EduManage workspace</p>
          </div>
        </div>
        <div className="flex flex-shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="text-slate-200 hover:bg-white/10 hover:text-white"
            onClick={chat.resetChat}
            aria-label="Start a new chat"
            title="New chat"
          >
            <RotateCcw size={17} aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="text-slate-200 hover:bg-white/10 hover:text-white"
            onClick={() => chat.setIsOpen(false)}
            aria-label="Close AI Assistant"
          >
            <X size={19} aria-hidden="true" />
          </Button>
        </div>
      </header>

      {role !== "super_user" && (
        <div className="border-b border-slate-200 bg-white px-4 py-3">
          <label htmlFor="ai-chat-student" className="mb-1.5 block text-xs font-semibold text-slate-600">
            Student context
          </label>
          <select
            id="ai-chat-student"
            value={chat.selectedStudentId}
            onChange={(event) => chat.selectStudent(event.target.value)}
            disabled={studentsLoading || chat.sending}
            className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <option value="">
              {role === "parent" ? "All my children" : role === "teacher" ? "All assigned students" : "School-wide context"}
            </option>
            {students.map((student) => (
              <option key={student.id} value={student.id}>
                {student.name} · Class {student.class}{student.section ? `-${student.section}` : ""}
              </option>
            ))}
          </select>
          {studentsLoading && <p className="mt-1 text-xs text-slate-400">Loading permitted students…</p>}
          {studentsError && <p className="mt-1 text-xs text-red-700" role="status">{studentsError}</p>}
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-slate-50 p-4" aria-live="polite">
        {chat.messages.length === 0 && !chat.sending && (
          <div className="m-auto max-w-xs text-center">
            <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-100 text-blue-700">
              <Bot size={24} aria-hidden="true" />
            </span>
            <p className="font-semibold text-slate-800">How can I help?</p>
            <p className="mt-1 text-sm leading-6 text-slate-500">
              Ask a question and I’ll use information available to your account.
            </p>
          </div>
        )}

        {chat.messages.map((message) => (
          <div
            key={message.id}
            className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-6 shadow-sm ${
                message.role === "user"
                  ? "rounded-br-md bg-blue-700 text-white"
                  : "rounded-bl-md border border-slate-200 bg-white text-slate-800"
              }`}
            >
              <div className={`mb-1 text-[11px] font-semibold ${message.role === "user" ? "text-blue-100" : "text-slate-500"}`}>
                {message.role === "user" ? "You" : "EduManage AI"}
              </div>
              <p className="whitespace-pre-wrap break-words">{message.content}</p>
            </div>
          </div>
        ))}

        {chat.sending && (
          <div className="flex justify-start" role="status" aria-label="AI assistant is responding">
            <div className="flex items-center gap-2 rounded-2xl rounded-bl-md border border-slate-200 bg-white px-4 py-3 text-sm text-slate-500 shadow-sm">
              <LoaderCircle size={16} className="animate-spin text-blue-700" aria-hidden="true" />
              Thinking…
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {chat.error && (
        <div className="mx-3 mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" role="alert">
          {chat.error}
        </div>
      )}

      <form onSubmit={handleSend} className="border-t border-slate-200 bg-white p-3">
        <div className="flex items-end gap-2">
          <textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={handleInputKeyDown}
            maxLength={2000}
            rows={2}
            disabled={chat.sending}
            aria-label="Message the AI Assistant"
            placeholder="Type a message…"
            className="min-h-[2.75rem] max-h-32 w-full resize-y rounded-xl border border-input bg-white px-3 py-2.5 text-sm shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          />
          <Button
            type="submit"
            size="icon"
            disabled={chat.sending || !draft.trim()}
            aria-label="Send message"
            className="h-11 w-11 flex-shrink-0 rounded-xl bg-blue-700 hover:bg-blue-800"
          >
            <Send size={17} aria-hidden="true" />
          </Button>
        </div>
        <p className="mt-2 px-1 text-[11px] text-slate-400">Enter to send · Shift+Enter for a new line</p>
      </form>
    </section>
  );
}
