// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import RoleChips from './RoleChips';

// The table rows live in the server-rendered page, outside the island.
function mountTable() {
  const host = document.createElement('div');
  host.id = 'tables';
  host.innerHTML = `
    <section data-role-group>
      <table><tbody>
        <tr data-roles="holder builder" id="fee"></tr>
        <tr data-roles="spo" id="pool"></tr>
      </tbody></table>
    </section>
    <section data-role-group id="governance">
      <table><tbody>
        <tr data-roles="drep" id="drep"></tr>
      </tbody></table>
    </section>`;
  document.body.appendChild(host);
  const jump = document.createElement('li');
  jump.dataset.jump = 'governance';
  jump.id = 'jump-governance';
  document.body.appendChild(jump);
  return host;
}

const hidden = (id: string) => (document.getElementById(id) as HTMLElement).hidden;

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

describe('RoleChips', () => {
  it('starts on All with every row shown', () => {
    mountTable();
    render(<RoleChips target="#tables" />);
    expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true');
    expect(['fee', 'pool', 'drep'].map(hidden)).toEqual([false, false, false]);
  });

  it('hides rows without the chosen role and shows all again on All', () => {
    const host = mountTable();
    render(<RoleChips target="#tables" />);

    fireEvent.click(screen.getByRole('button', { name: 'I run a pool' }));
    expect(screen.getByRole('button', { name: 'I run a pool' }).getAttribute('aria-pressed')).toBe('true');
    expect(['fee', 'pool', 'drep'].map(hidden)).toEqual([true, false, true]);
    // A group with no row left is hidden as a whole.
    const groups = host.querySelectorAll<HTMLElement>('[data-role-group]');
    expect([...groups].map((g) => g.hidden)).toEqual([false, true]);
    // The jump link to the hidden group goes too.
    expect(hidden('jump-governance')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'I hold ada' }));
    expect(['fee', 'pool', 'drep'].map(hidden)).toEqual([false, true, true]);

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(['fee', 'pool', 'drep'].map(hidden)).toEqual([false, false, false]);
    expect([...groups].map((g) => g.hidden)).toEqual([false, false]);
    expect(hidden('jump-governance')).toBe(false);
  });

  it('shows the chips once hydrated, never in the server HTML', async () => {
    const { renderToString } = await import('react-dom/server');
    expect(renderToString(<RoleChips target="#tables" />)).toMatch(/<fieldset[^>]*hidden/);
    mountTable();
    const { container } = render(<RoleChips target="#tables" />);
    expect((container.querySelector('fieldset') as HTMLFieldSetElement).hidden).toBe(false);
  });

  it('is styled so the hidden attribute wins over the page layout of the chips', async () => {
    // The page gives .role-chips display: flex, which beats [hidden] unless a rule restores it.
    const { readFileSync } = await import('node:fs');
    const page = readFileSync(`${process.cwd()}/src/pages/protocol-parameters/index.astro`, 'utf8');
    expect(page).toMatch(/:global\(\.role-chips\[hidden\]\)\s*\{\s*display:\s*none;/);
  });

  it('offers the five chips', () => {
    mountTable();
    render(<RoleChips target="#tables" />);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual([
      'All',
      'I hold ada',
      "I'm a DRep",
      'I run a pool',
      'I build on Cardano',
    ]);
  });
});
