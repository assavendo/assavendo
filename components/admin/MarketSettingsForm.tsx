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

  function announceSubmit(_event: FormEvent<HTMLFormElement>) {
    setFeedback("Envoi de la modification en cours…");
  }

  return (
    <form action={action} className={className} style={style} onInvalidCapture={explainInvalid} onSubmit={announceSubmit}>
      {children}
      <p className="muted small" style={{ gridColumn: "1 / -1", margin: 0 }}>
        Le motif est obligatoire (15 caractères minimum) et sera conservé dans le journal d’audit.
      </p>
      <p className="muted small" role="status" aria-live="polite" style={{ gridColumn: "1 / -1", margin: 0, minHeight: "1.4em" }}>
        {feedback}
      </p>
      <SaveButton />
    </form>
  );
}
