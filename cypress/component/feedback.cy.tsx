import {
  FeedbackHeaderButton,
  FeedbackPanelProvider,
  MyFeedback,
  PostDetail,
  PostList,
  SecurityReports,
} from '@/features/feedback';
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
  createdAt: new Date('2026-12-01T10:00:00Z'),
});
const LOOKING_GLASS = post('datum-cloud.enhancements.934', 'Looking glass for the edge', {
  votes: 3,
});

function seeded(extra: (qc: QueryClient) => void = () => {}) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  qc.setQueryData(feedbackKeys.posts('open'), [LOOKING_GLASS, WILDCARDS, PROBES]);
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
              <div className="bg-background min-h-screen p-6">{ui}</div>
            </FeedbackPanelProvider>
            <Toaster />
          </AppProvider>
        </ConformAdapter>
      </QueryClientProvider>
    </ThemeProvider>,
    { initialEntries: [url], path: '*' }
  );
}

const rows = () => cy.get('ul > li');

describe('feedback', () => {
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

  describe('PostList', () => {
    it('lists the open posts, most voted first, with each one’s status and your vote', () => {
      mountIn(<PostList />);
      rows().should('have.length', 3);
      rows().eq(0).should('contain.text', PROBES.title).and('contain.text', 'Planning');
      rows().eq(1).should('contain.text', WILDCARDS.title).and('contain.text', 'In progress');
      rows().eq(1).should('contain.text', 'Being built');
      rows().eq(2).should('contain.text', LOOKING_GLASS.title).and('contain.text', 'Open');
      rows().eq(1).find('[data-e2e="feedback-vote"]').should('have.attr', 'aria-pressed', 'true');
      rows().eq(0).find('[data-e2e="feedback-vote"]').should('have.attr', 'aria-pressed', 'false');
      cy.contains('a', WILDCARDS.title).should(
        'have.attr',
        'href',
        '/feedback/posts/datum-cloud.enhancements.913'
      );
      cy.screenshot('feedback-roadmap', { capture: 'viewport' });
    });

    it('searches and sorts what is loaded', () => {
      mountIn(<PostList />);
      cy.get('[aria-label="Search posts"]').type('probes');
      rows().should('have.length', 1).and('contain.text', PROBES.title);
      cy.get('[aria-label="Search posts"]').clear().type('nothing like this');
      cy.contains('no posts match');
      cy.get('[aria-label="Search posts"]').clear();
      cy.get('[aria-label="Sort posts"]').click();
      cy.contains('[role="option"]', 'Trending').click();
      rows().eq(0).should('contain.text', WILDCARDS.title);
    });

    it('votes for a post without leaving the list, as the signed-in person', () => {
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
    it('shows the post, whether you follow it, and its progress', () => {
      mountIn(<PostDetail postName={WILDCARDS.name} />);
      cy.contains('h1', WILDCARDS.title);
      cy.get('[data-e2e="feedback-post-body"] li').should('have.length', 2);
      cy.get('[data-e2e="feedback-post-body"] li').first().should('have.text', 'First part');
      cy.contains("You follow this post. We'll tell you when it moves.");
      cy.contains('button', 'Stop following');
      cy.contains('Being built');
      cy.contains('A pull request was opened');
      cy.contains('a', 'Discuss it on GitHub').should('have.attr', 'href', WILDCARDS.url);
      cy.screenshot('feedback-post', { capture: 'viewport' });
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
  });

  describe('FeedbackPanel', () => {
    const open = () => {
      mountIn(<FeedbackHeaderButton />);
      cy.get('[data-e2e="feedback-open"]').click();
      cy.contains('Send feedback');
    };

    it('sends feedback with where it came from, and says what happens next', () => {
      cy.intercept('POST', '**/resourcesearchqueries*', { body: { status: { results: [] } } });
      cy.intercept('POST', '**/submissions*', (req) => {
        req.reply({ statusCode: 201, body: { metadata: { name: 'sub-1' }, spec: req.body.spec } });
      }).as('submit');
      open();
      cy.get('input[name="title"]').type('Status should say what it is waiting for');
      cy.get('textarea[name="body"]').type('When a load balancer is not ready I cannot tell why.');
      cy.screenshot('feedback-panel', { capture: 'viewport' });
      cy.contains('button', 'Send feedback').click();
      cy.wait('@submit').then(({ request }) => {
        expect(request.url).to.include('/users/me/control-plane/apis/feedback.miloapis.com');
        expect(request.body.spec).to.include({
          kind: 'idea',
          title: 'Status should say what it is waiting for',
          body: 'When a load balancer is not ready I cannot tell why.',
        });
        expect(request.body.spec.context.client).to.equal('portal');
        expect(request.body.spec.context.pageURL).to.be.a('string');
        expect(request.body.spec).not.to.have.property('userRef');
      });
      cy.contains("Thanks, we've got it");
      cy.contains('a', 'See your feedback').should('have.attr', 'href', '/feedback/mine');
    });

    it('does not send without a summary and details', () => {
      cy.intercept('POST', '**/submissions*', cy.spy().as('submit'));
      open();
      cy.contains('button', 'Send feedback').click();
      cy.contains('Give it a one-line summary');
      cy.contains('Tell us more');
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
      cy.get('input[name="title"]').type('Health probes');
      cy.wait('@search').its('request.body.spec.query').should('eq', 'Health probes');
      cy.contains('Is it one of these?');
      cy.contains(PROBES.title);
      cy.contains('button', 'Vote instead').click();
      cy.wait('@vote').its('request.body.metadata.name').should('eq', `${PROBES.name}.u1`);
      cy.contains('Vote added');
      cy.get('@submit').should('not.have.been.called');
    });

    it('still lets you send when search is down', () => {
      cy.intercept('POST', '**/resourcesearchqueries*', { statusCode: 503, body: {} }).as('search');
      open();
      cy.get('input[name="title"]').type('Health probes');
      cy.wait('@search');
      cy.contains('Is it one of these?').should('not.exist');
      cy.contains('button', 'Send feedback').should('not.be.disabled');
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
      cy.contains('button', 'File report').click();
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
      cy.get('@search').should('not.have.been.called');
    });
  });
});
