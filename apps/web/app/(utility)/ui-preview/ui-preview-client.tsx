'use client';

import { useState } from 'react';

import { Button, Dialog, TextField, ThemeToggle } from '@orvynd/ui';

export function UiPreview({ surface }: { readonly surface: 'Public' | 'Admin' }) {
  const [dialogOpen, setDialogOpen] = useState(false);

  return (
    <main className="orvynd-preview" data-testid="ui-preview">
      <header className="orvynd-preview__row">
        <div>
          <p>{surface} surface</p>
          <h1>Orvynd UI primitives</h1>
        </div>
        <ThemeToggle />
      </header>

      <section className="orvynd-preview__section" aria-labelledby={`${surface}-buttons`}>
        <h2 id={`${surface}-buttons`}>Buttons</h2>
        <div className="orvynd-preview__row">
          <Button>Primary action</Button>
          <Button variant="secondary">Secondary action</Button>
          <Button variant="danger">Destructive action</Button>
          <Button disabled>Disabled action</Button>
        </div>
      </section>

      <section className="orvynd-preview__section" aria-labelledby={`${surface}-form`}>
        <h2 id={`${surface}-form`}>Form fields</h2>
        <form
          className="orvynd-preview__section"
          onSubmit={(event) => {
            event.preventDefault();
          }}
        >
          <TextField label="Project name" hint="Use the public project title." defaultValue="Example project" />
          <TextField
            label="Release version"
            hint="Use a semantic version such as 1.0.0."
            error="Release version is required."
            required
          />
          <div>
            <Button type="submit">Validate fields</Button>
          </div>
        </form>
      </section>

      <section className="orvynd-preview__section" aria-labelledby={`${surface}-dialog`}>
        <h2 id={`${surface}-dialog`}>Dialog</h2>
        <div>
          <Button data-testid="open-dialog" onClick={() => setDialogOpen(true)}>
            Open example dialog
          </Button>
        </div>
        <Dialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          title="Publish project"
          description="Review the project before publishing it to the public catalog."
          footer={
            <>
              <Button variant="secondary" onClick={() => setDialogOpen(false)}>
                Cancel
              </Button>
              <Button onClick={() => setDialogOpen(false)}>Confirm publish</Button>
            </>
          }
        >
          <p>This dialog uses the native top layer, focus containment and Escape handling.</p>
        </Dialog>
      </section>
    </main>
  );
}
