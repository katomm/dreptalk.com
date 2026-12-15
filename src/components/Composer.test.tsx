// @vitest-environment happy-dom
// DOM tests for the proposer picker in the composer: it renders only when the
// page hands over a real choice, and the choice travels as actAs.
import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import Composer from './Composer.tsx';
import { dispatchReply } from '@/lib/forum/replyEvent.js';
import { dispatchQuote } from '@/lib/forum/quoteEvent.js';
import { act } from '@testing-library/react';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const TWO = {
  proposers: [
    { proposerStakeAddr: 'stake1aaa', label: 'Org A' },
    { proposerStakeAddr: 'stake1bbb', label: 'Org B' },
  ],
  allowSelf: false,
};

function stubFetch() {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, slug: 'x', postId: 'p1' }), { status: 201 }));
  vi.stubGlobal('fetch', fetchMock);
  // The composer reloads or navigates after a successful post.
  vi.stubGlobal('sessionStorage', { setItem: vi.fn(), getItem: vi.fn() });
  return fetchMock;
}

function sentBody(fetchMock: ReturnType<typeof stubFetch>) {
  const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
  return JSON.parse(init.body as string) as Record<string, unknown>;
}

describe('Composer proposer picker', () => {
  it('renders no picker without options', () => {
    render(<Composer mode="topic" categorySlug="proposal-drafts" />);
    expect(screen.queryByLabelText('Post as')).toBeNull();
  });

  it('renders no picker for a single proposer and no own role', () => {
    render(
      <Composer
        mode="topic"
        categorySlug="proposal-drafts"
        mandateOptions={{ proposers: [TWO.proposers[0]], allowSelf: false }}
      />,
    );
    expect(screen.queryByLabelText('Post as')).toBeNull();
  });

  it('offers the proposers, first one selected, and as yourself only with a writer role', () => {
    render(<Composer mode="topic" categorySlug="proposal-drafts" mandateOptions={{ ...TWO, allowSelf: true }} />);
    const select = screen.getByLabelText('Post as') as unknown as HTMLSelectElement;
    expect(select.value).toBe('stake1aaa');
    expect(Array.from(select.options).map((o) => o.text)).toEqual(['Org A', 'Org B', 'As yourself']);
  });

  it('sends the chosen proposer as actAs for a new topic', async () => {
    const fetchMock = stubFetch();
    render(<Composer mode="topic" categorySlug="proposal-drafts" mandateOptions={TWO} />);
    fireEvent.change(screen.getByLabelText('Post as'), { target: { value: 'stake1bbb' } });
    fireEvent.change(document.getElementById('composer-title') as HTMLInputElement, { target: { value: 'My draft' } });
    fireEvent.change(document.querySelector('textarea') as HTMLTextAreaElement, { target: { value: 'Body text' } });
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentBody(fetchMock).actAs).toEqual({ proposerStakeAddr: 'stake1bbb' });
  });

  it('sends self when as yourself is chosen, for a reply', async () => {
    const fetchMock = stubFetch();
    render(<Composer mode="post" topicId="t1" categorySlug="proposal-drafts" mandateOptions={{ ...TWO, allowSelf: true }} />);
    fireEvent.change(screen.getByLabelText('Post as'), { target: { value: 'self' } });
    fireEvent.change(document.querySelector('textarea') as HTMLTextAreaElement, { target: { value: 'A reply' } });
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentBody(fetchMock).actAs).toBe('self');
  });

  it('sends no actAs without a picker', async () => {
    const fetchMock = stubFetch();
    render(<Composer mode="post" topicId="t1" categorySlug="governance-actions" />);
    fireEvent.change(document.querySelector('textarea') as HTMLTextAreaElement, { target: { value: 'A reply' } });
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect('actAs' in sentBody(fetchMock)).toBe(false);
  });
});

describe('Composer draft invite', () => {
  const ONE = { proposers: [TWO.proposers[0]], allowSelf: false, inviteLabel: 'DRep Alice' };

  it('Composer shows the picker for one grant plus an invite', () => {
    render(<Composer mode="topic" categorySlug="proposal-drafts" mandateOptions={ONE} />);
    const select = screen.getByLabelText('Post as') as unknown as HTMLSelectElement;
    expect(select.value).toBe('stake1aaa');
    expect(Array.from(select.options).map((o) => o.text)).toEqual(['Org A', 'As yourself, invited by DRep Alice']);
  });

  it('sends invite when the invite entry is chosen', async () => {
    const fetchMock = stubFetch();
    render(<Composer mode="topic" categorySlug="proposal-drafts" mandateOptions={ONE} />);
    const select = screen.getByLabelText('Post as') as unknown as HTMLSelectElement;
    const inviteOption = Array.from(select.options).find((o) => o.text.startsWith('As yourself, invited by'))!;
    fireEvent.change(select, { target: { value: inviteOption.value } });
    fireEvent.change(document.getElementById('composer-title') as HTMLInputElement, { target: { value: 'My draft' } });
    fireEvent.change(document.querySelector('textarea') as HTMLTextAreaElement, { target: { value: 'Body text' } });
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentBody(fetchMock).actAs).toBe('invite');
  });

  it('inviteOnly sends invite without a picker', async () => {
    const fetchMock = stubFetch();
    render(<Composer mode="post" topicId="t1" categorySlug="proposal-drafts" inviteOnly />);
    expect(screen.queryByLabelText('Post as')).toBeNull();
    fireEvent.change(document.querySelector('textarea') as HTMLTextAreaElement, { target: { value: 'A reply' } });
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentBody(fetchMock).actAs).toBe('invite');
  });
});

const VOTE = { role: 'drep' as const, key: 'drep1abc', name: 'DRep Bob', used: 3 };

describe('Composer vote reply mode', () => {
  it('shows the vote header, the one reply line and the counter', () => {
    render(<Composer mode="post" topicId="t1" topicSlug="my-action" voteReply={VOTE} />);
    expect(screen.getByText('Replying to the vote of', { exact: false }).textContent).toBe('Replying to the vote of DRep Bob');
    expect(screen.getByText("This is your team's one reply to this vote. You can edit it later. Follow-ups go in the thread.")).toBeTruthy();
    expect(screen.getByText('3 of 10 vote replies used')).toBeTruthy();
  });

  it('sends the vote reference', async () => {
    const fetchMock = stubFetch();
    render(<Composer mode="post" topicId="t1" topicSlug="my-action" voteReply={VOTE} />);
    fireEvent.change(document.querySelector('textarea') as HTMLTextAreaElement, { target: { value: 'Thanks' } });
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(sentBody(fetchMock).voteRef).toEqual({ role: 'drep', key: 'drep1abc' });
  });

  it('leaves vote mode on a Reply click and sends a plain reply', async () => {
    const fetchMock = stubFetch();
    render(<Composer mode="post" topicId="t1" topicSlug="my-action" voteReply={VOTE} />);
    act(() => dispatchReply({ postId: 'p7', author: 'Carol' }));
    expect(screen.queryByText('Replying to the vote of', { exact: false })).toBeNull();
    fireEvent.change(document.querySelector('textarea') as HTMLTextAreaElement, { target: { value: 'A reply' } });
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = sentBody(fetchMock);
    expect(body.parentPostId).toBe('p7');
    expect('voteRef' in body).toBe(false);
  });

  it('leaves vote mode on Cancel', async () => {
    const fetchMock = stubFetch();
    render(<Composer mode="post" topicId="t1" topicSlug="my-action" voteReply={VOTE} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('3 of 10 vote replies used')).toBeNull();
    fireEvent.change(document.querySelector('textarea') as HTMLTextAreaElement, { target: { value: 'A comment' } });
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect('voteRef' in sentBody(fetchMock)).toBe(false);
  });

  it('links the existing reply when the slot is taken', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      JSON.stringify({ error: 'vote_reply_taken', message: 'Your team has already replied to this vote', existingPostId: 'p-old' }),
      { status: 409 },
    )));
    render(<Composer mode="post" topicId="t1" topicSlug="my-action" voteReply={VOTE} />);
    fireEvent.change(document.querySelector('textarea') as HTMLTextAreaElement, { target: { value: 'Thanks' } });
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    const link = await screen.findByRole('link', { name: 'View reply' });
    expect(screen.getByRole('alert').textContent).toContain('Your team has already replied to this vote');
    expect(link.getAttribute('href')).toBe('/t/my-action/?tab=discussion#post-p-old');
  });

  it('appends a quote from the rationale panel, which has no post id', () => {
    render(<Composer mode="post" topicId="t1" topicSlug="my-action" voteReply={VOTE} />);
    act(() => dispatchQuote({ author: 'DRep Bob', href: '/dreps/bob/vote/my-action/', text: 'Too vague' }));
    expect((document.querySelector('textarea') as HTMLTextAreaElement).value).toContain(
      '[DRep Bob](/dreps/bob/vote/my-action/) wrote:\n\n> Too vague',
    );
  });
});
