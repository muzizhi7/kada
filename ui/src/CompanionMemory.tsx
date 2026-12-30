import { useRef, useState } from "react";
import { Check, Copy, LoaderCircle } from "lucide-react";
import { errorText, time, type MemoryAtom } from "./api";
import { copyNote } from "./companion-data";

function Note({ note, busy, feedback, copy }: {
  note: MemoryAtom;
  busy: string;
  feedback: string;
  copy: (note: MemoryAtom, text: HTMLParagraphElement | null) => void;
}) {
  const text = useRef<HTMLParagraphElement>(null);
  return <article>
    <small>{note.sources.join(" · ")} · {time(note.updatedAt)}</small>
    <p ref={text}>{note.content}</p>
    <button className="pet-link" disabled={!!busy} onClick={() => copy(note, text.current)}>
      {busy === note.id ? <LoaderCircle className="spin" /> :
        feedback === "已复制这条记忆" ? <Check /> : <Copy />}复制这条记忆
    </button>
    {feedback && <small role="status">{feedback}</small>}
  </article>;
}

export function Notes({ notes, project }: { notes: MemoryAtom[]; project: string }) {
  const [pending, setPending] = useState("");
  const [feedback, setFeedback] = useState({ id: "", text: "" });
  async function copy(note: MemoryAtom, paragraph: HTMLParagraphElement | null) {
    setFeedback({ id: "", text: "" });
    setPending(note.id);
    try {
      const { state } = await copyNote(note);
      if (state === "manual" && paragraph?.isConnected) {
        const range = document.createRange();
        range.selectNodeContents(paragraph);
        window.getSelection()?.removeAllRanges();
        window.getSelection()?.addRange(range);
      }
      const text = state === "changed" ? "内容已经更新，请重新打开桌宠核对。" :
        state === "manual" ? "请手动复制已选中的文字。" : "已复制这条记忆";
      setFeedback({ id: note.id, text });
    } catch (error) {
      setFeedback({ id: note.id, text: errorText(error) });
    } finally { setPending(""); }
  }
  return <section className="pet-notes">
    <h1>{project}</h1>
    <small>保存在本机的 {notes.length} 条记忆，点复制可单独带到新对话。</small>
    {notes.map(note => <Note key={note.id} note={note} busy={pending} copy={copy}
      feedback={feedback.id === note.id ? feedback.text : ""} />)}
  </section>;
}
