// =====================================================
// PLAN §23 — AI Tutor 聊天面板（含快捷按钮 §23 / TutorQuickActions）
// =====================================================
import { useEffect, useRef, useState } from "react";
import type { TutorChatMessage } from "../../types";
import { Icon, TypingDots } from "../ui";
import TutorQuickActions, { DEFAULT_QUICK_ACTIONS } from "./TutorQuickActions";
import { MarkdownBlock } from "./markdown";

function BlackDogAvatar({ size = 16 }: { size?: number }) {
  return (
    <img
      src={`${import.meta.env.BASE_URL}black-dog-face.png`}
      alt="黑狗"
      width={size}
      height={size}
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        objectFit: "cover",
        flexShrink: 0,
      }}
    />
  );
}

export interface TutorChatPanelProps {
  messages: TutorChatMessage[];
  busy: boolean;
  onSend: (message: string) => void;
  disabled?: boolean;
  description?: string;
}

export default function TutorChatPanel({
  messages,
  busy,
  onSend,
  disabled,
  description = "围绕当前步骤回答 · 基于你的课程资料",
}: TutorChatPanelProps) {
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({
      top: scrollRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [messages.length, busy]);

  const send = (text: string) => {
    const t = text.trim();
    if (!t || busy || disabled) return;
    onSend(t);
    setInput("");
  };

  return (
    <aside className="learn-tutor" aria-label="Black Dog 助教">
      <div className="learn-tutor-header">
        <h3>
          <BlackDogAvatar size={18} /> Black Dog · 黑狗
        </h3>
        <span className="muted" style={{ fontSize: 12 }}>
          {description}
        </span>
      </div>

      <div className="learn-tutor-messages" ref={scrollRef} aria-live="polite">
        {messages.length === 0 && !busy && (
          <div className="muted" style={{ padding: 16, fontSize: 13, lineHeight: 1.7 }}>
            还没有对话。你可以问我：<br />
            · 这个概念为什么成立？<br />
            · 给我一个例子<br />
            · 我哪里理解错了？<br /><br />
            点击下方快捷按钮或直接提问，黑狗会结合课程资料作答。
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`learn-msg learn-msg-${m.role}`}>
            <div className="learn-msg-role">
              {m.role === "user" ? "你" : <><BlackDogAvatar size={14} /> 黑狗</>}
            </div>
            <div className="learn-msg-content">
              <MarkdownBlock content={m.content} />
            </div>
            {m.citedChunks && m.citedChunks.length > 0 && (
              <div className="learn-msg-cites">
                {m.citedChunks.map((c, i) => (
                  <span key={i} className="tag">
                    <Icon name="book" size={11} /> {c.title}
                    {c.section ? ` §${c.section}` : ""}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
        {busy && (
          <div className="learn-msg learn-msg-assistant" aria-label="黑狗正在思考">
            <div className="learn-msg-role">
              <BlackDogAvatar size={14} /> 黑狗
            </div>
            <div className="learn-msg-content">
              <TypingDots />
            </div>
          </div>
        )}
      </div>

      <TutorQuickActions
        actions={DEFAULT_QUICK_ACTIONS}
        disabled={busy || disabled}
        onPick={send}
      />

      <div className="learn-tutor-input">
        <label htmlFor="tutor-input" className="sr-only">问黑狗</label>
        <textarea
          id="tutor-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="问问黑狗…（Enter 发送，Shift+Enter 换行）"
          disabled={disabled}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(input);
            }
          }}
        />
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span className="muted" style={{ fontSize: 11 }}>
            <kbd>Enter</kbd> 发送 · <kbd>Shift</kbd>+<kbd>Enter</kbd> 换行
          </span>
          <button
            className="secondary"
            disabled={busy || disabled || !input.trim()}
            onClick={() => send(input)}
            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
            aria-label="发送消息"
          >
            <Icon name="send" size={14} /> 发送
          </button>
        </div>
      </div>
    </aside>
  );
}
