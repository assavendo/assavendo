"use client";

import { useState, type FormEvent, type InvalidEvent, type ReactNode } from "react";
import { useFormStatus } from "react-dom";

type Action = (formData: FormData) => void | Promise<void>;

type Props = {
  action: Action;
  className: string;
  style?: React.CSSProperties;
  children: ReactNode;
};

function SaveButton() {
  const { pending } = useFormStatus();
  return (
    <button className="btn btn-primary" type="submit" disabled={pending} aria-live="polite">
      {pending ? "Enregistrement…" : "Enregistrer ce marché"}
    </button>
  );
}

function SubmissionStatus() {
  const { pending } = useFormStatus();
  return (
    <p className="muted small" role="status" aria-live="polite" style={{ gridColumn: "1 / -1", margin: 0, minHeight: "1.4em" }}>
      {pending ? "Envoi de la modification en cours…" : ""}
    </p>
  );
}

export function MarketSettingsForm({ action, className, style, children }: Props) {
  const [feedback, setFeedback] = useState("");

  function explainInvalid(event: InvalidEvent<HTMLFormElement>) {
    const field = event.target;
    if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)) return;
    if (field.name === "reason" && field.validity.tooShort) {
      setFeedback("Le motif doit contenir au moins 15 caractères.");
    } else if (field.name === "reason" && field.validity.valueMissing) {
      setFeedback("Ajoutez un motif de 15 caractères minimum avant l’enregistrement.");
    } else {
      setFeedback("Vérifiez les champs signalés par le navigateur avant l’enregistrement.");
    }
  }

  function clearValidationFeedback(_event: FormEvent<HTMLFormElement>) {
    setFeedback("");
  }

  return (
    <form action={action} className={className} style={style} onInvalidCapture={explainInvalid} onSubmit={clearValidationFeedback}>
      {children}
      <p className="muted small" style={{ gridColumn: "1 / -1", margin: 0 }}>
        Le motif est obligatoire (15 caractères minimum) et sera conservé dans le journal d’audit.
      </p>
      {feedback ? <p className="muted small" role="alert" style={{ gridColumn: "1 / -1", margin: 0 }}>{feedback}</p> : null}
      <SubmissionStatus />
      <SaveButton />
    </form>
  );
}
