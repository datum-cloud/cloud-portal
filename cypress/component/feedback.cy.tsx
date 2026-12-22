import { UserDropdown } from '@/components/header/user-dropdown';
import {
  FeedbackHeaderButton,
  FeedbackPanelProvider,
  FeedbackSettings,
  MyFeedback,
  PostDetail,
  PostList,
  RoadmapBoard,
  SecurityReports,
} from '@/features/feedback';
import { httpClient } from '@/modules/axios/axios.client';
import { configureBrowserClient } from '@/modules/control-plane/setup.client';
import { AppProvider } from '@/providers/app.provider';
import {
  feedbackKeys,
  type FeedbackPost,
  type FeedbackSecurityReport,
  type FeedbackSubmission,
} from '@/resources/feedback';
import type { User } from '@/resources/users';
import { env } from '@/utils/env';
import { ConformAdapter } from '@datum-cloud/datum-ui/form/adapters/conform';
import { ThemeProvider } from '@datum-cloud/datum-ui/theme';
import { Toaster } from '@datum-cloud/datum-ui/toast';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useLocation } from 'react-router';
import { toast } from 'sonner';

const USER = { sub: 'u1', email: 'ada@example.com', fullName: 'Ada' } as unknown as User;

const post = (name: string, title: string, extra: Partial<FeedbackPost> = {}): FeedbackPost => ({
  name,
  title,
  summary: `${title} in a sentence or two, so the row has something to show.`,
  bodyHtml: `<p>${title}.</p><ul><li>First part</li><li>Second part</li></ul>`,
  state: 'none',
  categories: [],
  votes: 0,
  trendingScore: 0,
  history: [],
  createdAt: new Date('2026-11-01T10:00:00Z'),
  ...extra,
});

const WILDCARDS = post('datum-cloud.enhancements.913', 'Wildcard hostnames on load balancers', {
  summary: 'High-Level Summary Let *.example.com reach one load balancer.',
  state: 'in-progress',
  stage: 'picked-up',
  votes: 12,
  trendingScore: 900,
  categories: ['deliver'],
  url: 'https://github.com/datum-cloud/enhancements/issues/913',
  history: [
    { stage: 'requested', at: new Date('2026-10-01T09:00:00Z') },
    {
      stage: 'picked-up',
      at: new Date('2026-12-10T09:00:00Z'),
      cause: 'A pull request was opened',
    },
  ],
});
const PROBES = post('datum-cloud.enhancements.803', 'Instance health and readiness probes', {
  state: 'planning',
  votes: 40,
  trendingScore: 100,
  categories: ['build'],
  createdAt: new Date('2026-12-01T10:00:00Z'),
});
const LOOKING_GLASS = post('datum-cloud.enhancements.934', 'Looking glass for the edge', {
  votes: 3,
  categories: ['deliver'],
});
const CUSTOM_HOSTNAMES = post('datum-cloud.enhancements.700', 'Custom hostnames', {
  state: 'shipped',
  stage: 'released',
  votes: 30,
  updatedAt: new Date('2026-12-05T10:00:00Z'),
});

function seeded(extra: (qc: QueryClient) => void = () => {}) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(feedbackKeys.posts('open'), [LOOKING_GLASS, WILDCARDS, PROBES]);
  qc.setQueryData(feedbackKeys.posts('shipped'), [CUSTOM_HOSTNAMES]);
  qc.setQueryData(feedbackKeys.votes(), [WILDCARDS.name]);
  qc.setQueryData(feedbackKeys.follows(), [{ postName: WILDCARDS.name, reason: 'voted' }]);
  qc.setQueryData(feedbackKeys.post(WILDCARDS.name), WILDCARDS);
  extra(qc);
  return qc;
}

function mountIn(ui: ReactNode, qc: QueryClient = seeded(), url = '/') {
  cy.mount(
    <ThemeProvider>
      <QueryClientProvider client={qc}>
        <ConformAdapter>
          <AppProvider initialUser={USER}>
            <FeedbackPanelProvider>
              <div className="bg-card min-h-screen p-6">{ui}</div>
            </FeedbackPanelProvider>
            <Toaster />
          </AppProvider>
        </ConformAdapter>
      </QueryClientProvider>
    </ThemeProvider>,
    { initialEntries: [url], path: '*' }
  );
}

const rows = () => cy.get('ul.divide-y > li');

describe('feedback', () => {
  // As in the app: API calls go through the browser client, which turns
  // failed responses into AppErrors before the feedback service sees them.
  before(() => configureBrowserClient());

  before(() => {
    // The built app reads this from window.ENV; a component test has none.
    (env.public as { feedbackEnabled: boolean }).feedbackEnabled = true;
  });

  beforeEach(() => {
    cy.viewport(1280, 900);
    // Anything the cache doesn't answer fails loudly instead of reaching out.
    cy.intercept('**/control-plane/**', { statusCode: 500, body: {} }).as('unexpected');
  });

  // A toast left up would sit over the next test's buttons.
  afterEach(() => {
    cy.then(() => {
      toast.dismiss();
    });
    cy.get('[data-sonner-toast]').should('not.exist');
  });

  describe('RoadmapBoard', () => {
    const column = (state: string) => cy.get(`[data-e2e="feedback-column-${state}"]`);

    it('sorts the roadmap into planned, in progress and shipped', () => {
      mountIn(<RoadmapBoard />);
      column('planning').should('contain.text', 'Planned').and('contain.text', PROBES.title);
      column('in-progress').should('contain.text', WILDCARDS.title);
      column('shipped').should('contain.text', CUSTOM_HOSTNAMES.title);
      // A request nobody has picked up isn't on the roadmap yet.
      cy.contains(LOOKING_GLASS.title).should('not.exist');
      cy.contains('a', 'See requests')
        .should('have.attr', 'href', '/feedback/requests')
        .and('contain.text', '1 request is waiting');
      cy.contains('a', WILDCARDS.title).should(
        'have.attr',
        'href',
        '/feedback/posts/datum-cloud.enhancements.913'
      );
      cy.screenshot('feedback-roadmap', { capture: 'viewport' });
    });

    it('lets you vote from a card, but not for something that already shipped', () => {
      cy.intercept('POST', '**/votes*', { statusCode: 201, body: {} }).as('vote');
      mountIn(<RoadmapBoard />);
      column('shipped').find('[data-e2e="feedback-vote"]').should('not.exist');
      column('shipped').should('contain.text', '30');
      column('in-progress')
        .find('[data-e2e="feedback-vote"]')
        .should('have.attr', 'aria-pressed', 'true');
      column('planning').find('[data-e2e="feedback-vote"]').click();
      cy.wait('@vote').its('request.body.metadata.name').should('eq', `${PROBES.name}.u1`);
      column('planning')
        .find('[data-e2e="feedback-vote"]')
        .should('have.attr', 'aria-pressed', 'true');
    });

    it("says what didn't load instead of calling it empty", () => {
      mountIn(
        <RoadmapBoard />,
        seeded((qc) => qc.removeQueries({ queryKey: feedbackKeys.posts('open') }))
      );
      for (const state of ['planning', 'in-progress']) {
        column(state)
          .should('contain.text', "Couldn't load these")
          .and('not.contain.text', 'right now');
      }
      column('shipped').should('contain.text', CUSTOM_HOSTNAMES.title);
    });

    it('says so when a column has nothing in it', () => {
      mountIn(
        <RoadmapBoard />,
        seeded((qc) => qc.setQueryData(feedbackKeys.posts('shipped'), []))
      );
      column('shipped').should('contain.text', 'Nothing has shipped yet.');
    });
  });

  describe('PostList', () => {
    it('lists the open requests, most voted first, with your vote', () => {
      mountIn(<PostList />);
      rows().should('have.length', 3);
      rows().eq(0).should('contain.text', PROBES.title).and('contain.text', 'Planning');
      rows().eq(1).should('contain.text', WILDCARDS.title).and('contain.text', 'Being built');
      // A template's opening heading is left out of the one-line excerpt.
      rows().eq(1).should('contain.text', 'Let *.example.com reach one load balancer.');
      rows().eq(1).should('not.contain.text', 'High-Level Summary');
      // A request nobody has picked up has no status to show.
      rows().eq(2).should('contain.text', LOOKING_GLASS.title);
      rows().eq(2).find('[data-e2e="feedback-post-status"]').should('not.exist');
      rows().eq(1).find('[data-e2e="feedback-vote"]').should('have.attr', 'aria-pressed', 'true');
      rows().eq(0).find('[data-e2e="feedback-vote"]').should('have.attr', 'aria-pressed', 'false');
      cy.contains('a', WILDCARDS.title).should(
        'have.attr',
        'href',
        '/feedback/posts/datum-cloud.enhancements.913'
      );
      cy.screenshot('feedback-requests', { capture: 'viewport' });
    });

    it('searches, sorts and narrows by product area', () => {
      mountIn(<PostList />);
      cy.get('[aria-label="Search requests"]').type('probes');
      rows().should('have.length', 1).and('contain.text', PROBES.title);
      cy.get('[aria-label="Search requests"]').clear().type('nothing like this');
      cy.contains('no requests match');
      cy.get('[aria-label="Search requests"]').clear();
      cy.get('[aria-label="Sort requests"]').should('contain.text', 'Most votes').click();
      cy.contains('[role="option"]', 'Trending').click();
      rows().eq(0).should('contain.text', WILDCARDS.title);
      cy.get('[aria-label="Sort requests"]').click();
      cy.contains('[role="option"]', 'Newest').click();
      rows().eq(0).should('contain.text', PROBES.title);

      cy.get('[aria-label="Product areas"]').contains('button', 'deliver').click();
      rows().should('have.length', 2);
      rows().should('not.contain.text', PROBES.title);
      cy.get('[aria-label="Product areas"]')
        .contains('button', 'deliver')
        .should('have.attr', 'aria-pressed', 'true')
        .and('contain.text', '2');
      cy.get('[aria-label="Product areas"]').contains('button', 'All').click();
      rows().should('have.length', 3);
    });

    it('opens the feedback form from the page', () => {
      mountIn(
        <>
          <FeedbackHeaderButton />
          <PostList />
        </>
      );
      cy.contains("Can't find it?").parent().parent().contains('button', 'Send feedback').click();
      cy.get('[data-e2e="feedback-form"]').should('be.visible');
    });

    it('votes for a request without leaving the list, as the signed-in person', () => {
      cy.intercept('POST', '**/votes*', { statusCode: 201, body: {} }).as('vote');
      mountIn(<PostList />);
      rows().eq(0).find('[data-e2e="feedback-vote"]').should('contain.text', '40').click();
      cy.wait('@vote').then(({ request }) => {
        expect(request.url).to.include('/users/me/control-plane/apis/feedback.miloapis.com');
        expect(request.body.metadata.name).to.equal(`${PROBES.name}.u1`);
        expect(request.body.spec).to.deep.equal({
          postRef: { name: PROBES.name },
          source: 'portal',
        });
      });
      rows().eq(0).find('[data-e2e="feedback-vote"]').should('have.attr', 'aria-pressed', 'true');
      // The click voted; it didn't follow the row's link to the post.
      rows().should('have.length', 3);
    });

    describe('the count after a vote', () => {
      const VOTE = '[data-e2e="feedback-vote"]';
      /** The service's own copy of the post, with the total it has counted. */
      const served = (total: number, state = 'planning') => ({
        metadata: { name: PROBES.name },
        status: { title: PROBES.title, state, votes: { total } },
      });

      /** Reads the lists again, as happens once they go stale. */
      const refetchLists = (qc: QueryClient) =>
        cy.then(() => qc.invalidateQueries({ queryKey: feedbackKeys.lists() }));

      it('keeps your vote while the service still gives the old total', () => {
        cy.intercept('POST', '**/votes*', { statusCode: 201, body: {} }).as('vote');
        cy.intercept('GET', '**/posts?*', { body: { items: [served(40)] } }).as('list');
        const qc = seeded();
        mountIn(<PostList />, qc);
        rows().eq(0).find(VOTE).should('contain.text', '40').click();
        cy.wait('@vote');
        rows().eq(0).find(VOTE).should('have.text', '41');
        // The vote reads its own post again, not every post in the list.
        cy.get('@list.all').should('have.length', 0);
        refetchLists(qc);
        cy.wait('@list');
        // Only the served post is left, so the refetch is what is on screen.
        rows().should('have.length', 1);
        rows().eq(0).find(VOTE).should('have.text', '41');
      });

      it('does not add it twice once the service has counted it', () => {
        cy.intercept('POST', '**/votes*', { statusCode: 201, body: {} });
        cy.intercept('GET', '**/posts?*', { body: { items: [served(41)] } }).as('list');
        const qc = seeded();
        mountIn(<PostList />, qc);
        rows().eq(0).find(VOTE).click();
        rows().eq(0).find(VOTE).should('have.text', '41');
        refetchLists(qc);
        cy.wait('@list');
        rows().should('have.length', 1);
        rows().eq(0).find(VOTE).should('have.text', '41');
      });

      it('holds on the roadmap and on the post page too', () => {
        cy.intercept('POST', '**/votes*', { statusCode: 201, body: {} });
        cy.intercept('GET', '**/posts?*', { body: { items: [served(40)] } }).as('list');
        cy.intercept('GET', `**/posts/${PROBES.name}`, { body: served(40) }).as('post');
        const qc = seeded((qc) => qc.setQueryData(feedbackKeys.post(PROBES.name), PROBES));
        mountIn(
          <>
            <RoadmapBoard />
            <PostDetail postName={PROBES.name} />
          </>,
          qc
        );
        cy.get('article').parent().find(VOTE).should('contain.text', 'Vote · 40').click();
        refetchLists(qc);
        cy.wait('@list');
        cy.wait('@post');
        cy.contains(WILDCARDS.title).should('not.exist');
        cy.get(`[data-e2e="feedback-column-planning"] ${VOTE}`).should('have.text', '41');
        cy.get('article').parent().find(VOTE).should('contain.text', '· 41');
      });

      it('goes back when voting fails', () => {
        cy.intercept('POST', '**/votes*', { statusCode: 403, body: {} }).as('vote');
        mountIn(<PostList />);
        rows().eq(0).find(VOTE).click();
        cy.wait('@vote');
        rows().eq(0).find(VOTE).should('have.text', '40');
      });

      it('leaves the row where it was', () => {
        cy.intercept('POST', '**/votes*', { statusCode: 201, body: {} }).as('vote');
        const tied = { ...LOOKING_GLASS, votes: 12, createdAt: new Date('2026-10-01T10:00:00Z') };
        mountIn(
          <PostList />,
          seeded((qc) => qc.setQueryData(feedbackKeys.posts('open'), [tied, WILDCARDS, PROBES]))
        );
        rows().eq(2).should('contain.text', tied.title).find(VOTE).click();
        cy.wait('@vote');
        rows().eq(2).should('contain.text', tied.title).find(VOTE).should('have.text', '13');
      });
    });

    it('takes a vote off', () => {
      cy.intercept('DELETE', '**/votes/*', { statusCode: 200, body: {} }).as('unvote');
      mountIn(<PostList />);
      rows().eq(1).find('[data-e2e="feedback-vote"]').click();
      cy.wait('@unvote').its('request.url').should('include', `/votes/${WILDCARDS.name}.u1`);
      rows().eq(1).find('[data-e2e="feedback-vote"]').should('have.attr', 'aria-pressed', 'false');
    });

    it('puts the vote back when voting fails', () => {
      cy.intercept('POST', '**/votes*', {
        statusCode: 403,
        body: { message: 'verify your email address to vote' },
      }).as('vote');
      mountIn(<PostList />);
      rows().eq(0).find('[data-e2e="feedback-vote"]').click();
      cy.wait('@vote');
      rows().eq(0).find('[data-e2e="feedback-vote"]').should('have.attr', 'aria-pressed', 'false');
    });
  });

  describe('PostDetail', () => {
    it('shows the post, whether you follow it, and how far it has got', () => {
      mountIn(<PostDetail postName={WILDCARDS.name} />);
      cy.contains('h1', WILDCARDS.title);
      cy.get('[data-e2e="feedback-post-body"] li').should('have.length', 2);
      cy.get('[data-e2e="feedback-post-body"] li').first().should('have.text', 'First part');
      cy.get('[data-e2e="feedback-vote"]')
        .should('have.attr', 'aria-pressed', 'true')
        .and('contain.text', 'Voted · 12');
      cy.get('[data-e2e="feedback-follow"]')
        .should('have.attr', 'aria-pressed', 'true')
        .and('contain.text', 'Stop following');
      // Requested, planned and being built are reached; released is ahead.
      cy.get('[data-e2e="feedback-step"]').should('have.length', 4);
      cy.get('[data-e2e="feedback-step"][data-done="true"]').should('have.length', 3);
      cy.get('[data-e2e="feedback-step"][aria-current="step"]')
        .should('contain.text', 'Being built')
        .and('contain.text', 'A pull request was opened');
      cy.get('[data-e2e="feedback-step"]').last().should('have.attr', 'data-done', 'false');
      cy.contains('a', 'Discuss it on GitHub').should('have.attr', 'href', WILDCARDS.url);
      cy.screenshot('feedback-post', { capture: 'viewport' });
    });

    it('follows a post', () => {
      cy.intercept('POST', '**/subscriptions*', { statusCode: 201, body: {} }).as('follow');
      mountIn(
        <PostDetail postName={WILDCARDS.name} />,
        seeded((qc) => qc.setQueryData(feedbackKeys.follows(), []))
      );
      cy.get('[data-e2e="feedback-follow"]').should('contain.text', 'Follow').click();
      cy.wait('@follow').then(({ request }) => {
        expect(request.body.metadata.name).to.equal(`${WILDCARDS.name}.u1`);
        expect(request.body.spec.reason).to.equal('manual');
      });
    });

    it('says a closed post is closed instead of showing steps', () => {
      const closed = post('datum-cloud.enhancements.650', 'An old idea', { state: 'closed' });
      mountIn(
        <PostDetail postName={closed.name} />,
        seeded((qc) => qc.setQueryData(feedbackKeys.post(closed.name), closed))
      );
      cy.contains('This post is closed.');
      cy.get('[data-e2e="feedback-step"]').should('not.exist');
      cy.get('[data-e2e="feedback-vote"]').should('not.exist');
    });

    it('renders the body from an allow-list, never as raw HTML', () => {
      const hostile = post('datum-cloud.enhancements.666', 'A hostile body', {
        bodyHtml:
          '<p onclick="window.pwned = 1">Hello <img src="https://example.com/x.png" alt="a diagram" onerror="window.pwned = 1"></p>' +
          '<script>window.pwned = 1</script><iframe src="https://example.com"></iframe>' +
          '<a href="javascript:window.pwned = 1">bad link</a> <a href="https://datum.net/docs">good link</a>' +
          '<form action="https://example.com"><input name="password"></form>',
      });
      mountIn(
        <PostDetail postName={hostile.name} />,
        seeded((qc) => qc.setQueryData(feedbackKeys.post(hostile.name), hostile))
      );
      cy.get('[data-e2e="feedback-post-body"]').within(() => {
        cy.contains('Hello');
        cy.get('script, iframe, img, form, input, [onclick], [onerror]').should('not.exist');
        // The image is a link, so reading the post doesn't load it.
        cy.contains('a', 'a diagram').should('have.attr', 'href', 'https://example.com/x.png');
        cy.contains('a', 'good link')
          .should('have.attr', 'href', 'https://datum.net/docs')
          .and('have.attr', 'rel', 'noreferrer nofollow');
        cy.contains('bad link').should('not.have.attr', 'href');
      });
      cy.window().its('pwned').should('be.undefined');
    });

    it('says so when the post is not there', () => {
      cy.intercept('GET', '**/posts/*', { statusCode: 404, body: { message: 'not found' } });
      mountIn(<PostDetail postName="datum-cloud.enhancements.1" />);
      cy.contains("we couldn't find that post");
    });

    it("says it didn't load when that is what happened", () => {
      mountIn(<PostDetail postName="datum-cloud.enhancements.1" />);
      cy.contains("couldn't load this post");
      cy.contains('may have been removed').should('not.exist');
    });
  });

  describe('the feedback form', () => {
    const open = () => {
      mountIn(<FeedbackHeaderButton />);
      cy.get('[data-e2e="feedback-open"]').click();
      cy.get('[data-e2e="feedback-form"]').should('be.visible');
    };
    const box = () => cy.get('[data-e2e="feedback-form"] textarea');

    it('sends what was typed in one box, with a title made from it and where it came from', () => {
      cy.intercept('POST', '**/resourcesearchqueries*', { body: { status: { results: [] } } });
      cy.intercept('POST', '**/submissions*', (req) => {
        req.reply({ statusCode: 201, body: { metadata: { name: 'sub-1' }, spec: req.body.spec } });
      }).as('submit');
      open();
      cy.contains('[role="radio"]', 'Problem').click();
      box().type('Status is vague{enter}When a load balancer is not ready I cannot tell why.');
      cy.screenshot('feedback-form', { capture: 'viewport' });
      cy.contains('button', 'Send').click();
      cy.wait('@submit').then(({ request }) => {
        expect(request.url).to.include('/users/me/control-plane/apis/feedback.miloapis.com');
        expect(request.body.spec).to.include({
          kind: 'bug',
          title: 'Status is vague',
          body: 'Status is vague\nWhen a load balancer is not ready I cannot tell why.',
        });
        expect(request.body.spec.context.client).to.equal('portal');
        expect(request.body.spec.context.pageURL).to.be.a('string');
        expect(request.body.spec).not.to.have.property('userRef');
      });
      cy.contains("Thanks, we've got it");
      cy.contains('a', 'See your feedback').should('have.attr', 'href', '/feedback/mine');
    });

    it('sends the request IDs of calls that failed before it', () => {
      cy.intercept('GET', '**/api/proxy/broken*', {
        statusCode: 500,
        headers: { 'x-request-id': 'req-failed-1' },
        body: { kind: 'Status', status: 'Failure', code: 500, message: 'boom' },
      });
      cy.intercept('POST', '**/resourcesearchqueries*', { body: { status: { results: [] } } });
      cy.intercept('POST', '**/submissions*', { statusCode: 201, body: { metadata: {} } }).as(
        'submit'
      );
      cy.then(() => httpClient.get('/broken').catch(() => undefined));
      open();
      box().type('The page broke when I saved.{ctrl+enter}');
      cy.wait('@submit')
        .its('request.body.spec.context.requestIDs')
        .should('deep.equal', ['req-failed-1']);
    });

    it('is an idea unless you say otherwise, and sends with Ctrl+Enter', () => {
      cy.intercept('POST', '**/resourcesearchqueries*', { body: { status: { results: [] } } });
      cy.intercept('POST', '**/submissions*', { statusCode: 201, body: { metadata: {} } }).as(
        'submit'
      );
      open();
      cy.contains('[role="radio"]', 'Idea').should('have.attr', 'aria-checked', 'true');
      box().type('Wildcard hostnames would save me a lot of setup.{ctrl+enter}');
      cy.wait('@submit').its('request.body.spec.kind').should('eq', 'idea');
    });

    it('does not send next to nothing', () => {
      cy.intercept('POST', '**/submissions*', cy.spy().as('submit'));
      open();
      cy.contains('button', 'Send').click();
      cy.contains('Tell us a little more first');
      box().type('short');
      cy.contains('button', 'Send').click();
      cy.contains('Tell us a little more first');
      cy.get('@submit').should('not.have.been.called');
    });

    it('offers similar posts while typing, and votes for one instead', () => {
      cy.intercept('POST', '**/resourcesearchqueries*', {
        body: { status: { results: [{ resource: { metadata: { name: PROBES.name } } }] } },
      }).as('search');
      cy.intercept('GET', `**/posts/${PROBES.name}`, {
        body: {
          metadata: { name: PROBES.name },
          status: { title: PROBES.title, state: 'planning', votes: { total: 40 } },
        },
      });
      cy.intercept('POST', '**/votes*', { statusCode: 201, body: {} }).as('vote');
      cy.intercept('POST', '**/submissions*', cy.spy().as('submit'));
      open();
      box().type('Health probes for instances');
      // The draft's keywords are searched for, not its sentence.
      cy.wait('@search').its('request.body.spec.query').should('eq', 'health probes instances');
      cy.contains('Already asked for?');
      cy.contains(PROBES.title);
      cy.contains('button', 'Vote instead').click();
      cy.wait('@vote').its('request.body.metadata.name').should('eq', `${PROBES.name}.u1`);
      cy.contains('Vote added');
      cy.get('[data-e2e="feedback-form"]').should('not.exist');
      cy.get('@submit').should('not.have.been.called');
    });

    it('offers nothing when search only finds posts that share a stray word', () => {
      cy.intercept('POST', '**/resourcesearchqueries*', {
        body: { status: { results: [{ resource: { metadata: { name: PROBES.name } } }] } },
      }).as('search');
      cy.intercept('GET', `**/posts/${PROBES.name}`, {
        body: {
          metadata: { name: PROBES.name },
          status: { title: PROBES.title, state: 'planning', votes: { total: 40 } },
        },
      }).as('post');
      open();
      box().type('Record Terms of Service acceptance for every new instance');
      cy.wait('@search');
      cy.wait('@post');
      cy.contains('Already asked for?').should('not.exist');
      cy.contains(PROBES.title).should('not.exist');
    });

    it('still lets you send when search is down', () => {
      cy.intercept('POST', '**/resourcesearchqueries*', { statusCode: 503, body: {} }).as('search');
      open();
      box().type('Health probes for instances');
      cy.wait('@search');
      cy.contains('Already asked for?').should('not.exist');
      cy.contains('button', 'Send').should('not.be.disabled');
    });

    it('keeps what you wrote and attached when it is closed by accident', () => {
      cy.intercept('POST', '**/resourcesearchqueries*', { body: { status: { results: [] } } });
      open();
      box().type('Wildcard hostnames would save me a lot of setup.');
      cy.contains('[role="radio"]', 'Problem').click();
      cy.get('[data-e2e="feedback-form"] [data-e2e="feedback-attachment-input"]').selectFile(
        { fileName: 'notes.txt', contents: Cypress.Buffer.from('boom') },
        { force: true }
      );
      cy.get('[data-e2e="feedback-form"] [data-e2e="feedback-attachment"]').should(
        'have.length',
        1
      );
      cy.get('body').type('{esc}');
      cy.get('[data-e2e="feedback-form"]').should('not.exist');
      cy.get('[data-e2e="feedback-open"]').click();
      box().should('have.value', 'Wildcard hostnames would save me a lot of setup.');
      cy.contains('[role="radio"]', 'Problem').should('have.attr', 'aria-checked', 'true');
      cy.get('[data-e2e="feedback-form"] [data-e2e="feedback-attachment"]')
        .should('have.length', 1)
        .and('contain.text', 'notes.txt');
    });

    it('sends once when Ctrl+Enter is pressed again while it is sending', () => {
      cy.intercept('POST', '**/resourcesearchqueries*', { body: { status: { results: [] } } });
      cy.intercept('POST', '**/submissions*', {
        statusCode: 201,
        body: { metadata: { name: 'sub-1' } },
        delay: 800,
      }).as('submit');
      open();
      box().type('Wildcard hostnames would save me a lot of setup.{ctrl+enter}');
      cy.get('[data-e2e="feedback-form"] button[type="submit"]').should('be.disabled');
      box().type('{ctrl+enter}{ctrl+enter}');
      cy.wait('@submit');
      cy.contains("Thanks, we've got it");
      cy.get('@submit.all').should('have.length', 1);
      // Sent, so the next one starts blank.
      cy.contains('button', 'Send another').click();
      box().should('have.value', '');
    });

    const FORM = '[data-e2e="feedback-form"]';
    const picked = () => cy.get(`${FORM} [data-e2e="feedback-attachment"]`);
    const pick = (...files: { name: string; text?: string; bytes?: number[] }[]) =>
      cy.get(`${FORM} [data-e2e="feedback-attachment-input"]`).selectFile(
        files.map(({ name, text = 'boom', bytes }) => ({
          fileName: name,
          contents: bytes ? Cypress.Buffer.from(bytes) : Cypress.Buffer.from(text),
        })),
        { force: true }
      );
    const stubUploads = () => {
      let n = 0;
      cy.intercept('POST', '**/resourcesearchqueries*', { body: { status: { results: [] } } });
      cy.intercept('POST', '**/submissions*', { statusCode: 201, body: { metadata: {} } }).as(
        'submit'
      );
      // Last, so it wins over the submissions route, which its path also matches.
      cy.intercept('POST', '/api/feedback/uploads/**', (req) => {
        req.reply({
          statusCode: 201,
          body: { uploadRef: `up-${++n}`, name: req.query.name, contentType: 'text/plain' },
        });
      }).as('upload');
    };

    it('sends the files you attach, and not one you take off again', () => {
      stubUploads();
      open();
      box().type('The deploy failed and did not say why.');
      pick({ name: 'deploy.log' }, { name: 'wrong.txt' });
      picked().should('have.length', 2);
      cy.get('[aria-label="Remove wrong.txt"]').click();
      picked().should('have.length', 1).and('contain.text', 'deploy.log');
      cy.screenshot('feedback-form-attachment', { capture: 'viewport' });
      cy.contains(`${FORM} button`, 'Send').click();
      cy.wait('@upload')
        .its('request.url')
        .should('include', '/api/feedback/uploads/submissions?name=deploy.log');
      cy.wait('@submit')
        .its('request.body.spec.attachments')
        .should('deep.equal', [
          { uploadRef: 'up-1', name: 'deploy.log', contentType: 'text/plain' },
        ]);
      cy.get('@upload.all').should('have.length', 1);
    });

    it('attaches a pasted screenshot, and leaves pasted text alone', () => {
      stubUploads();
      open();
      const paste = (fill: (data: DataTransfer) => void) =>
        box().then(($box) => {
          const data = new DataTransfer();
          fill(data);
          $box[0].dispatchEvent(
            new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })
          );
        });
      const image = new File([new Uint8Array([1, 2, 3])], 'image.png', { type: 'image/png' });
      paste((data) => data.items.add(image));
      picked().should('have.length', 1).and('contain.text', 'image.png');
      // A document puts a picture of the text next to the text.
      paste((data) => {
        data.items.add(image);
        data.setData('text/plain', 'copied words');
      });
      picked().should('have.length', 1);
    });

    it('says what is wrong with a file it cannot take, and stops at five', () => {
      stubUploads();
      open();
      pick({ name: 'backup.zip', bytes: [0x50, 0x4b, 3, 4, 0, 0] });
      cy.contains('[role="alert"]', "backup.zip can't be attached");
      picked().should('not.exist');
      pick(...['1', '2', '3', '4', '5', '6'].map((n) => ({ name: `${n}.log` })));
      picked().should('have.length', 5);
      cy.contains('[role="alert"]', 'You can attach up to 5 files.');
      cy.contains(`${FORM} button`, 'Attach').should('not.exist');
    });

    it('keeps what you wrote when a file is refused, and sends once it is removed', () => {
      stubUploads();
      cy.intercept('POST', '/api/feedback/uploads/**', {
        statusCode: 422,
        body: { code: 'FILE_REFUSED', message: 'the file looks like malware' },
      }).as('refused');
      open();
      box().type('The deploy failed and did not say why.');
      pick({ name: 'bad.pdf.txt' });
      cy.contains(`${FORM} button`, 'Send').click();
      cy.wait('@refused');
      cy.contains("Couldn't attach bad.pdf.txt: the file looks like malware");
      box().should('have.value', 'The deploy failed and did not say why.');
      cy.get('@submit.all').should('have.length', 0);
      cy.get('[aria-label="Remove bad.pdf.txt"]').click();
      cy.contains(`${FORM} button`, 'Send').click();
      cy.wait('@submit').its('request.body.spec').should('not.have.property', 'attachments');
    });

    it('points security problems at the private form', () => {
      open();
      cy.contains('a', 'Report it privately').should('have.attr', 'href', '/feedback/security');
    });

    it('is not there where feedback is switched off', () => {
      (env.public as { feedbackEnabled: boolean }).feedbackEnabled = false;
      mountIn(<FeedbackHeaderButton />);
      cy.get('[data-e2e="feedback-open"]').should('not.exist');
      cy.then(() => {
        (env.public as { feedbackEnabled: boolean }).feedbackEnabled = true;
      });
    });
  });

  describe('the user menu', () => {
    function Where() {
      return <output data-e2e="where">{useLocation().pathname}</output>;
    }
    const openMenu = () => {
      mountIn(
        <>
          <UserDropdown />
          <Where />
        </>
      );
      cy.get('[data-e2e="user-menu-trigger"]').click();
    };

    it('links to Feedback, under Account Settings', () => {
      openMenu();
      cy.get('[role="menuitem"]').then(($items) => {
        const labels = [...$items].map((item) => item.textContent?.trim());
        expect(labels.indexOf('Feedback')).to.equal(labels.indexOf('Account Settings') + 1);
      });
      cy.get('[data-e2e="user-menu-feedback"]').click();
      cy.get('[data-e2e="where"]').should('have.text', '/feedback');
    });

    it('has no Feedback link where feedback is switched off', () => {
      (env.public as { feedbackEnabled: boolean }).feedbackEnabled = false;
      openMenu();
      cy.contains('[role="menuitem"]', 'Account Settings');
      cy.get('[data-e2e="user-menu-feedback"]').should('not.exist');
      cy.then(() => {
        (env.public as { feedbackEnabled: boolean }).feedbackEnabled = true;
      });
    });
  });

  describe('FeedbackSettings', () => {
    const profileUrl = '**/feedbackprofiles/u1';
    const settings = (digestEmails = true) =>
      seeded((qc) => qc.setQueryData(feedbackKeys.profile(), { digestEmails }));
    const emails = () => cy.contains('[data-e2e="notification-settings-card"]', 'Feedback Emails');

    it('shows emails on for someone who has never saved a setting', () => {
      cy.intercept('GET', profileUrl, {
        statusCode: 404,
        body: {
          kind: 'Status',
          apiVersion: 'v1',
          status: 'Failure',
          reason: 'NotFound',
          code: 404,
          message: 'feedbackprofiles.feedback.miloapis.com "u1" not found',
          details: { name: 'u1', group: 'feedback.miloapis.com', kind: 'feedbackprofiles' },
        },
      }).as('read');
      mountIn(<FeedbackSettings />);
      cy.wait('@read');
      emails().find('[role="checkbox"]').should('have.attr', 'aria-checked', 'true');
      cy.contains("Couldn't load your feedback email setting").should('not.exist');
    });

    it('turns the digest email off, changing nothing else on the profile', () => {
      cy.intercept('PATCH', profileUrl, { body: { spec: { digestEmails: false } } }).as('patch');
      mountIn(<FeedbackSettings />, settings());
      emails().find('[role="checkbox"]').should('have.attr', 'aria-checked', 'true').click();
      emails().contains('button', 'Save').click();
      cy.wait('@patch').then(({ request }) => {
        expect(request.headers['content-type']).to.contain('application/merge-patch+json');
        expect(request.body).to.deep.equal({ spec: { digestEmails: false } });
      });
      cy.contains('Feedback emails saved');
      emails().find('[role="checkbox"]').should('have.attr', 'aria-checked', 'false');
      cy.screenshot('feedback-settings', { capture: 'viewport' });
    });

    it('makes the profile the first time someone saves', () => {
      cy.intercept('PATCH', profileUrl, { statusCode: 404, body: {} }).as('patch');
      cy.intercept('POST', '**/feedbackprofiles*', {
        statusCode: 201,
        body: { spec: { digestEmails: false } },
      }).as('create');
      mountIn(<FeedbackSettings />, settings());
      emails().find('[role="checkbox"]').click();
      emails().contains('button', 'Save').click();
      cy.wait('@patch');
      cy.wait('@create')
        .its('request.body')
        .should('deep.include', { kind: 'FeedbackProfile', metadata: { name: 'u1' } })
        .its('spec')
        .should('deep.equal', { digestEmails: false });
      cy.contains('Feedback emails saved');
    });

    it('lists followed posts and lets you stop following one, with an undo', () => {
      cy.intercept('DELETE', `**/subscriptions/${WILDCARDS.name}.u1`, { body: {} }).as('unfollow');
      cy.intercept('GET', '**/subscriptions?*', { body: { items: [] } }).as('follows');
      cy.intercept('POST', '**/subscriptions*', { statusCode: 201, body: {} }).as('follow');
      mountIn(<FeedbackSettings />, settings());
      cy.get('[data-e2e="feedback-followed-posts"]')
        .contains('a', WILDCARDS.title)
        .should('have.attr', 'href', `/feedback/posts/${WILDCARDS.name}`);
      cy.get('[data-e2e="feedback-unfollow"]').click();
      cy.wait('@unfollow');
      cy.contains(`Unfollowed ${WILDCARDS.title}`);
      cy.contains('Your vote stays.');
      cy.contains('[data-sonner-toast] button', 'Undo').click();
      cy.wait('@follow')
        .its('request.body.spec')
        .should('deep.equal', { postRef: { name: WILDCARDS.name }, reason: 'voted' });
    });

    it("says what didn't load instead of showing a setting", () => {
      mountIn(
        <FeedbackSettings />,
        seeded((qc) => qc.removeQueries({ queryKey: feedbackKeys.follows() }))
      );
      cy.contains("Couldn't load your feedback email setting");
      cy.contains("couldn't load the posts you follow");
      cy.get('[role="checkbox"]').should('not.exist');
    });
  });

  describe('MyFeedback', () => {
    const submissions: FeedbackSubmission[] = [
      {
        name: 'sub-2',
        kind: 'bug',
        title: 'Status is vague',
        body: 'private',
        phase: 'PendingReview',
        createdAt: new Date('2026-12-16T08:00:00Z'),
      },
      {
        name: 'sub-1',
        kind: 'idea',
        title: 'Make it purple',
        body: 'private',
        phase: 'Rejected',
        reason: 'Not something we plan to do.',
        createdAt: new Date('2026-11-20T08:00:00Z'),
      },
      {
        name: 'sub-0',
        kind: 'idea',
        title: 'Wildcards please',
        body: 'private',
        phase: 'Merged',
        postName: WILDCARDS.name,
        createdAt: new Date('2026-11-01T08:00:00Z'),
      },
    ];

    it("doesn't say you follow nothing when the posts didn't load", () => {
      mountIn(
        <MyFeedback />,
        seeded((qc) => {
          qc.setQueryData(feedbackKeys.submissions(), submissions);
          qc.removeQueries({ queryKey: feedbackKeys.details() });
        })
      );
      cy.contains("couldn't load the posts you follow");
      cy.contains("you don't follow any posts yet").should('not.exist');
    });

    it('shows what you sent with where it is, and the posts you follow', () => {
      mountIn(
        <MyFeedback />,
        seeded((qc) => qc.setQueryData(feedbackKeys.submissions(), submissions))
      );
      cy.contains('Status is vague').parents('li').should('contain.text', 'In review');
      cy.contains('Make it purple')
        .parents('li')
        .should('contain.text', 'Not accepted')
        .and('contain.text', 'Not something we plan to do.');
      cy.contains('Wildcards please')
        .parents('li')
        .should('contain.text', 'Added to an existing post')
        .find('a')
        .should('have.attr', 'href', `/feedback/posts/${WILDCARDS.name}`);
      cy.contains('h2', 'Posts you follow')
        .parent()
        .should('contain.text', WILDCARDS.title)
        .and('contain.text', 'Last change');
      cy.screenshot('feedback-mine', { capture: 'viewport' });
    });

    it('says so when there is nothing yet', () => {
      mountIn(
        <MyFeedback />,
        seeded((qc) => {
          qc.setQueryData(feedbackKeys.submissions(), []);
          qc.setQueryData(feedbackKeys.follows(), []);
        })
      );
      cy.contains("you haven't sent any feedback yet");
      cy.contains("you don't follow any posts yet");
    });
  });

  describe('SecurityReports', () => {
    const reports: FeedbackSecurityReport[] = [
      {
        name: 'sec-1',
        title: 'Tokens readable across projects',
        phase: 'Fixing',
        severity: 'high',
        timeline: [{ phase: 'Triaged', at: new Date('2026-12-02T08:00:00Z'), note: 'Confirmed' }],
        createdAt: new Date('2026-12-01T08:00:00Z'),
      },
    ];

    it('files a private report and never searches the roadmap', () => {
      cy.intercept('POST', '**/resourcesearchqueries*', cy.spy().as('search'));
      cy.intercept('POST', '**/securityreports*', (req) => {
        req.reply({ statusCode: 201, body: { metadata: { name: 'sec-2' }, spec: req.body.spec } });
      }).as('file');
      mountIn(
        <SecurityReports />,
        seeded((qc) => qc.setQueryData(feedbackKeys.securityReports(), reports))
      );
      cy.contains('Tokens readable across projects')
        .parents('li')
        .should('contain.text', 'Being fixed')
        .and('contain.text', 'Severity: high')
        .and('contain.text', 'Confirmed');
      cy.contains("Don't paste passwords, tokens or other customers' data");
      cy.get('input[name="title"]').type('Session cookie readable from scripts');
      cy.get('textarea[name="description"]').type('The session cookie is missing HttpOnly.');
      cy.screenshot('feedback-security', { capture: 'viewport' });
      cy.intercept('POST', '/api/feedback/uploads/**', {
        statusCode: 201,
        body: { uploadRef: 'up-9', name: 'poc.txt', contentType: 'text/plain' },
      }).as('upload');
      cy.get('[data-e2e="feedback-attachment-input"]').selectFile(
        { fileName: 'poc.txt', contents: Cypress.Buffer.from('curl …') },
        { force: true }
      );
      cy.contains('[data-e2e="feedback-attachment"]', 'poc.txt');
      cy.contains('button', 'File report').click();
      cy.wait('@upload').its('request.url').should('include', '/uploads/securityreports?');
      cy.wait('@file').then(({ request }) => {
        expect(request.body.kind).to.equal('SecurityReport');
        expect(request.body.spec).to.include({
          title: 'Session cookie readable from scripts',
          description: 'The session cookie is missing HttpOnly.',
        });
        expect(request.body.spec.context).to.deep.equal({ client: 'portal' });
        expect(request.body.spec.context).not.to.have.property('filedByAgent');
      });
      cy.contains('Report filed');
      cy.get('[data-e2e="feedback-attachment"]').should('not.exist');
      cy.get('@search').should('not.have.been.called');
    });
  });
});
