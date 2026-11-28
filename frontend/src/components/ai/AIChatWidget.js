import React, { createContext, useCallback, useContext, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import API from "../../utils/api";
import AIChatPanel from "./AIChatPanel";
import { MessageCircle, Sparkles } from "lucide-react";

const AIChatContext = createContext(null);

const getHistory = (messages) => {
  const recent = messages.slice(-10);
  const history = [];
  let totalLength = 0;

  for (let index = recent.length - 1; index >= 0; index -= 1) {
    const { role, content } = recent[index];
    if (!["user", "assistant"].includes(role) || typeof content !== "string") continue;

    const trimmedContent = content.trim();
    if (!trimmedContent || trimmedContent.length > 500 || totalLength + trimmedContent.length > 3000) continue;

    history.unshift({ role, content: trimmedContent });
    totalLength += trimmedContent.length;
  }

  return history;
};

function AIChatSession({ children, role }) {
  const [messages, setMessages] = useState([]);
  const [selectedStudentId, setSelectedStudentId] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const inFlightRef = useRef(false);
  const requestIdRef = useRef(0);
  const messageIdRef = useRef(0);

  const resetChat = useCallback(() => {
    requestIdRef.current += 1;
    setMessages([]);
    setError("");
  }, []);

  const selectStudent = useCallback((studentId) => {
    if (studentId === selectedStudentId) return;
    requestIdRef.current += 1;
    setSelectedStudentId(studentId);
    setMessages([]);
    setError("");
  }, [selectedStudentId]);

  const sendMessage = useCallback(async (value) => {
    const message = typeof value === "string" ? value.trim() : "";
    if (!message || message.length > 2000 || inFlightRef.current) return false;

    inFlightRef.current = true;
    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    const history = getHistory(messages);
    setSending(true);
    setError("");

    const userMessage = { id: ++messageIdRef.current, role: "user", content: message };
    setMessages((current) => [...current, userMessage]);

    try {
      const response = await API.post("/ai/chat", {
        message,
        history,
        context: role === "super_user"
          ? { scope: "platform" }
          : selectedStudentId
            ? { scope: "student", student_id: selectedStudentId }
            : { scope: "school" },
      });

      if (requestId !== requestIdRef.current) return false;

      const reply = response.data?.message;
      if (typeof reply !== "string" || !reply.trim()) {
        setError("The AI assistant returned an empty response. Please try again.");
        return false;
      }

      setMessages((current) => [
        ...current,
        { id: ++messageIdRef.current, role: "assistant", content: reply.trim() },
      ]);
      return true;
    } catch (requestError) {
      if (requestId !== requestIdRef.current) return false;

      const responseMessage = requestError.response?.data?.message;
      setError(
        typeof responseMessage === "string" && responseMessage.trim()
          ? responseMessage.trim().slice(0, 300)
          : "Unable to reach the AI assistant. Please try again."
      );
      return false;
    } finally {
      inFlightRef.current = false;
      setSending(false);
    }
  }, [messages, role, selectedStudentId]);

  const value = {
    messages,
    selectedStudentId,
    isOpen,
    setIsOpen,
    sending,
    error,
    resetChat,
    selectStudent,
    sendMessage,
  };

  return <AIChatContext.Provider value={value}>{children}</AIChatContext.Provider>;
}

export function AIChatProvider({ children }) {
  const { user } = useAuth();
  const identity = user
    ? `${user.role || ""}:${user.school_id || ""}:${user.id || ""}`
    : "anonymous";

  return (
    <AIChatSession key={identity} role={user?.role}>
      {children}
    </AIChatSession>
  );
}

export default function AIChatWidget() {
  const chat = useContext(AIChatContext);
  const { user } = useAuth();
  const [students, setStudents] = useState([]);
  const [studentsLoading, setStudentsLoading] = useState(false);
  const [studentsError, setStudentsError] = useState("");

  React.useEffect(() => {
    if (!["principal", "teacher", "parent"].includes(user?.role)) {
      setStudents([]);
      setStudentsLoading(false);
      setStudentsError("");
      return undefined;
    }

    let cancelled = false;
    setStudentsLoading(true);
    setStudentsError("");

    API.get("/ai/students")
      .then((response) => {
        const options = Array.isArray(response.data)
          ? response.data
            .filter((student) =>
              student &&
              (typeof student.id === "number" || /^\d+$/.test(String(student.id))) &&
              typeof student.name === "string"
            )
            .map((student) => ({
              id: String(student.id),
              name: student.name,
              class: student.class,
              section: student.section,
            }))
          : [];
        if (!cancelled) setStudents(options);
      })
      .catch(() => {
        if (!cancelled) {
          setStudents([]);
          setStudentsError("Student selection is temporarily unavailable.");
        }
      })
      .finally(() => {
        if (!cancelled) setStudentsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.role, user?.id, user?.school_id]);

  if (!chat) throw new Error("AIChatWidget must be used within AIChatProvider");

  return (
    <>
      {chat.isOpen ? (
        <AIChatPanel
          chat={chat}
          students={students}
          studentsLoading={studentsLoading}
          studentsError={studentsError}
          role={user?.role}
        />
      ) : (
        <button
          type="button"
          onClick={() => chat.setIsOpen(true)}
          className="fixed bottom-5 right-5 z-[60] inline-flex items-center gap-2 rounded-full bg-blue-700 px-5 py-3.5 text-sm font-semibold text-white shadow-xl transition hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
          aria-label="Open AI Assistant"
        >
          <Sparkles size={18} aria-hidden="true" />
          <span>AI Assistant</span>
          <MessageCircle size={17} aria-hidden="true" />
        </button>
      )}
    </>
  );
}
