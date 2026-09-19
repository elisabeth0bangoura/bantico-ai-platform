"use client";

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, Workflow } from "lucide-react";

type CreateFlowModalProps = {
  open: boolean;
  onClose: () => void;

  /**
   * The parent AutomationPage owns the Firebase write and saves the flow to:
   *
   * /Organisation/{OrganisationId}/WorkSpace/{WorkSpaceId}/AutomationFlows/{flowId}
   *
   * Keeping the write in the parent avoids creating the same flow twice.
   */
  onCreate: (name: string) => void | Promise<void>;
};

const MENU_EASE = [0.22, 1, 0.36, 1] as const;

const createFlowModalCss = `
.create-flow-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(0,0,0,.20);
  backdrop-filter: blur(2px);
  -webkit-backdrop-filter: blur(2px);
}

.create-flow-modal-panel {
  width: 100%;
  max-width: 388px;
  overflow: hidden;
  border: 1px solid rgba(0,0,0,.05);
  border-radius: 20px;
  background: #fff;
  color: #666;
  box-shadow:
    0 3px 12px rgba(0,0,0,.06),
    0 4px 16px rgba(0,0,0,.06),
    0 0 0 1px rgba(0,0,0,.03);
  font-family: "OpenRunde","Open Runde","Inter",ui-sans-serif,system-ui,sans-serif;
  letter-spacing: -.02em;
}

.create-flow-modal-body {
  padding: 24px 24px 0;
}

.create-flow-modal-header {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
}

.create-flow-modal-icon {
  width: 48px;
  height: 40px;
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  border: 1px solid #D6FE51;
  border-radius: 999px;
  color: #BBE62C;
}

.create-flow-modal-title {
  margin: 4px 0 0;
  color: #181925;
  font-size: 20px;
  line-height: 25px;
  font-weight: 500;
  text-align: center;
}

.create-flow-modal-description {
  max-width: 320px;
  margin: 0;
  color: #666;
  font-size: 14px;
  line-height: 20px;
  font-weight: 400;
  text-align: center;
  text-wrap: balance;
}

.create-flow-modal-field {
  margin-top: 20px;
}

.create-flow-modal-label {
  display: block;
  margin: 0 0 8px;
  color: #999;
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  text-align: left;
}

.create-flow-modal-input {
  box-sizing: border-box;
  width: 100%;
  height: 44px;
  padding: 0 14px;
  border: 1px solid #e8e8e8 !important;
  border-radius: 16px;
  outline: none;
  background: #fff;
  color: #181925;
  font: inherit;
  font-size: 14px;
  line-height: 20px;
  transition: border-color .15s ease, box-shadow .15s ease;
}

.create-flow-modal-input::placeholder {
  color: #b3b3b3;
}

.create-flow-modal-input:focus {
  border-color: #D6FE51 !important;
  box-shadow: 0 0 0 1px rgba(214,254,81,.40);
}

.create-flow-modal-footer {
  margin-top: 20px;
  padding: 20px 24px;
  border-top: 1px solid #f0f0f0;
}

.create-flow-modal-error {
  margin-bottom: 16px;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid #fecaca;
  border-radius: 14px;
  background: #fef2f2;
  color: #b91c1c;
  font-size: 12px;
  line-height: 16px;
}

.create-flow-modal-actions {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 12px;
}

.create-flow-modal-secondary-wrap {
  width: 42%;
}

.create-flow-modal-primary-wrap {
  min-width: 0;
  flex: 1.35;
}

.create-flow-modal-secondary,
.create-flow-modal-primary {
  box-sizing: border-box;
  width: 100%;
  height: 44px;
  padding: 0 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 0 !important;
  border-radius: 999px;
  font: inherit;
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition: background .15s ease, opacity .15s ease, transform .15s ease;
}

.create-flow-modal-secondary {
  background: #f0f0f0 !important;
  color: #666 !important;
}

.create-flow-modal-secondary:hover {
  background: #e8e8e8 !important;
}

.create-flow-modal-primary {
  background: #D6FE51 !important;
  color: #000 !important;
}

.create-flow-modal-primary:hover:not(:disabled) {
  opacity: .9;
}

.create-flow-modal-secondary:active,
.create-flow-modal-primary:active:not(:disabled) {
  transform: scale(.99);
}

.create-flow-modal-primary:disabled {
  background: #D6FE51 !important;
  color: #000 !important;
  opacity: .55;
  cursor: not-allowed;
}
`;

export default function CreateFlowModal({
  open,
  onClose,
  onCreate,
}: CreateFlowModalProps) {
  const [flowName, setFlowName] = useState("");
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (!open) return;

    setFlowName("");
    setError("");
    setCreating(false);

    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;

    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !creating) {
        onClose();
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose, creating]);

  async function submitFlow(event?: React.FormEvent) {
    event?.preventDefault();

    const name = flowName.trim();

    if (!name || creating) return;

    setError("");
    setCreating(true);

    try {
      /*
       * IMPORTANT:
       * Do not write to Firestore from this modal.
       *
       * AutomationPage receives this callback and creates the document at:
       * /Organisation/{OrganisationId}/WorkSpace/{WorkSpaceId}/AutomationFlows/{flowId}
       */
      await onCreate(name);
    } catch (err) {
      console.error("Failed to create flow:", err);
      setError("Failed to create flow.");
      setCreating(false);
    }
  }

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: createFlowModalCss }} />

      <AnimatePresence>
        {open ? (
          <motion.div
            className="create-flow-modal-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            onMouseDown={(event) => {
              if (event.target === event.currentTarget && !creating) {
                onClose();
              }
            }}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="create-flow-modal-title"
              className="create-flow-modal-panel"
              initial={{ opacity: 0, scale: 0.97, y: 4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98, y: 2 }}
              transition={{ duration: 0.18, ease: MENU_EASE }}
              onMouseDown={(event) => event.stopPropagation()}
            >
              <form onSubmit={submitFlow}>
                <div className="create-flow-modal-body">
                  <div className="create-flow-modal-header">
                    <div className="create-flow-modal-icon" aria-hidden="true">
                      <Workflow size={20} strokeWidth={1.6} />
                    </div>

                    <h2
                      id="create-flow-modal-title"
                      className="create-flow-modal-title"
                    >
                      Name your flow
                    </h2>

                    <p className="create-flow-modal-description">
                      Give this automation a clear name so you can easily identify it
                      later.
                    </p>
                  </div>

                  <div className="create-flow-modal-field">
                    <label
                      className="create-flow-modal-label"
                      htmlFor="create-flow-name"
                    >
                      Flow name
                    </label>

                    <input
                      id="create-flow-name"
                      className="create-flow-modal-input"
                      autoFocus
                      value={flowName}
                      onChange={(event) => {
                        setError("");
                        setFlowName(event.target.value);
                      }}
                      placeholder="e.g. Reddit customer outreach"
                    />
                  </div>
                </div>

                <div className="create-flow-modal-footer">
                  {error ? (
                    <div className="create-flow-modal-error">
                      <AlertCircle size={16} strokeWidth={1.8} />
                      <span>{error}</span>
                    </div>
                  ) : null}

                  <div className="create-flow-modal-actions">
                    <div className="create-flow-modal-secondary-wrap">
                      <button
                        type="button"
                        className="create-flow-modal-secondary"
                        onClick={onClose}
                        disabled={creating}
                      >
                        Cancel
                      </button>
                    </div>

                    <div className="create-flow-modal-primary-wrap">
                      <button
                        type="submit"
                        className="create-flow-modal-primary"
                        disabled={!flowName.trim() || creating}
                      >
                        {creating ? "Creating…" : "Create flow"}
                      </button>
                    </div>
                  </div>
                </div>
              </form>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  );
}
