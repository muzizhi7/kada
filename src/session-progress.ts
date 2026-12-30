// Keep explicit plans available for handoff without promoting them to findings.
export function splitSessionProgress(text: string) {
  const marker = /(?:^|[，,；;。！？!?\s])\s*(?:[-*•#]+\s*)?(?:下一步|接下来|后续计划|待办|还需(?:要)?|仍需(?:要)?|剩余工作|待验证|建议接下来|接下去|未完成项|后续需要|remaining work|next steps?\b|todo\b)[：:\s*]*/i.exec(text);
  if (!marker) return { progress: text.trim(), nextStep: "" };
  return {
    progress: text.slice(0, marker.index).trim(),
    nextStep: text.slice(marker.index + marker[0].length).trim(),
  };
}
