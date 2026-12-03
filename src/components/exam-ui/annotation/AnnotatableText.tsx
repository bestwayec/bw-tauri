import { useMemo } from "react";
import { canonicalText } from "@/lib/annotations";
import { AnnotatedRun, AnnotationToolbar, NoteEditor } from "./AnnotationUI";
import { useAnnotator } from "./useAnnotator";

/**
 * Static exam text (question prompt, group instructions) with exact-range
 * annotations. Never wraps inputs or option labels, so typing and choosing
 * answers is unaffected and scoring never sees annotation markup.
 */
export default function AnnotatableText(props: {
  scope: string;
  sourceId: string;
  text: string;
  className?: string;
  style?: React.CSSProperties;
  as?: "p" | "div";
}) {
  const canon = useMemo(() => canonicalText(props.text), [props.text]);
  const a = useAnnotator({ scope: props.scope, sourceId: props.sourceId, text: canon.text });
  const Tag = props.as ?? "p";
  return (
    <div className="anno-host" ref={a.rootRef} data-annotatable-root="true" {...a.rootHandlers}>
      <Tag className={props.className} style={props.style}>
        {canon.paragraphs.map((para, i) => (
          <span key={para.start} className={i > 0 ? "anno-inline-para" : undefined}>
            <AnnotatedRun text={canon.text} spans={a.doc.spans} start={para.start} end={para.end} onNoteClick={a.editNote} />
          </span>
        ))}
      </Tag>
      <AnnotationToolbar a={a} />
      <NoteEditor a={a} text={canon.text} />
    </div>
  );
}
