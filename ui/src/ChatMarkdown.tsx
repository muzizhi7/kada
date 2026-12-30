import { Marked, type MarkedToken, type Token, type Tokens } from "marked";
import markedCjkFriendly from "marked-cjk-friendly";
import { createElement, Fragment, memo, type ReactNode } from "react";
import { native } from "./native";

const markdown = new Marked({ gfm: true, breaks: true }, markedCjkFriendly());

function render(tokens: Token[]): ReactNode {
  return tokens.map((token, i) => <Fragment key={i}>{renderToken(token as MarkedToken)}</Fragment>);
}

function cells(row: Tokens.TableCell[]) {
  return row.map(({ header, tokens, align }, i) => {
    const Cell = header ? "th" : "td";
    return <Cell key={i} style={{ textAlign: align ?? undefined }}>{render(tokens)}</Cell>;
  });
}

// Model output and imported history are untrusted. Use React text nodes for HTML
// and never fetch remote images on the user's behalf.
function renderToken(token: MarkedToken): ReactNode {
  switch (token.type) {
    case "space": case "def": return null;
    case "html": case "escape": return token.text;
    case "text": return token.tokens ? render(token.tokens) : token.text;
    case "paragraph": return <p>{render(token.tokens)}</p>;
    case "heading": return createElement("h" + token.depth, null, render(token.tokens));
    case "blockquote": return <blockquote>{render(token.tokens)}</blockquote>;
    case "strong": return <strong>{render(token.tokens)}</strong>;
    case "em": return <em>{render(token.tokens)}</em>;
    case "del": return <del>{render(token.tokens)}</del>;
    case "hr": return <hr />;
    case "br": return <br />;
    case "codespan": return <code>{token.text}</code>;
    case "code": return <pre><code>{token.text}</code></pre>;
    case "checkbox": return <><input type="checkbox" checked={token.checked} disabled />{" "}</>;
    case "list_item": return <li>{render(token.tokens)}</li>;
    case "list": return token.ordered
      ? <ol start={token.start === "" ? 1 : token.start}>{render(token.items)}</ol>
      : <ul>{render(token.items)}</ul>;
    case "table": return <div className="chat-table"><table>
      <thead><tr>{cells(token.header)}</tr></thead>
      <tbody>{token.rows.map((row, i) => <tr key={i}>{cells(row)}</tr>)}</tbody>
    </table></div>;
    case "image": return token.text;
    case "link": {
      const label = render(token.tokens);
      if (!/^https?:\/\//i.test(token.href)) return label;
      // Desktop WebViews block external navigation. Keep the URL available for copying.
      if (native) return token.text === token.href ? label : <>{label} <code>{token.href}</code></>;
      return <a href={token.href} title={token.title ?? undefined} target="_blank" rel="noopener noreferrer">{label}</a>;
    }
  }
}

export const ChatMarkdown = memo(function ChatMarkdown({ text }: { text: string }) {
  try {
    return <div className="chat-markdown">{render(markdown.lexer(text))}</div>;
  } catch {
    // A malformed or deeply nested reply must not prevent reopening the conversation.
    return <div className="chat-plain">{text}</div>;
  }
});
