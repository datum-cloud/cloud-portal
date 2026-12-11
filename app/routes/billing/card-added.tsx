import BlankLayout from '@/layouts/blank.layout';
import { optionalSessionSub } from '@/utils/auth/require-session.server';
import { paths } from '@/utils/config/paths.config';
import { mergeMeta, metaObject } from '@/utils/helpers/meta.helper';
import { Button } from '@datum-cloud/datum-ui/button';
import { Card, CardContent } from '@datum-cloud/datum-ui/card';
import { Text, Title } from '@datum-cloud/datum-ui/typography';
import { Link, type LoaderFunctionArgs, type MetaFunction, useLoaderData } from 'react-router';

/**
 * Where Stripe Checkout sends someone after a hosted card page.
 *
 * The page is usually opened from a link the terminal printed (`datumctl
 * billing payment-methods add`), so the person may not be signed in to the
 * portal at all. It is public and shows nothing about the account: Stripe's
 * return URL is the same for every account and carries only the Checkout
 * session ID, and whoever is signed in here may not be the person who ran the
 * command. A session, if there is one, only adds a link back to the portal.
 *
 * The success URL is `/billing/card-added?session={CHECKOUT_SESSION_ID}` and
 * the cancel URL `/billing/card-added?cancelled=true`.
 */

export type CardAddedOutcome = 'added' | 'cancelled' | 'unknown';

/**
 * Which page to show for a return URL. Cancelling wins, so a cancel link that
 * also carries a session ID never claims a card was added.
 */
export function cardAddedOutcome(url: URL): CardAddedOutcome {
  if (url.searchParams.get('cancelled') === 'true') return 'cancelled';
  if (url.searchParams.get('session')?.startsWith('cs_')) return 'added';
  return 'unknown';
}

export const meta: MetaFunction = mergeMeta(() => [
  ...metaObject('Card Added'),
  { name: 'robots', content: 'noindex' },
]);

export const loader = ({ request, context }: LoaderFunctionArgs) => {
  return {
    outcome: cardAddedOutcome(new URL(request.url)),
    signedIn: optionalSessionSub(context) !== null,
  };
};

const COPY: Record<CardAddedOutcome, { title: string; body: string[]; portalLink: string }> = {
  added: {
    title: 'Your card has been added',
    body: [
      'You can close this tab and go back to your terminal. The agent or command you were using will pick it up from here.',
      'It can take a few seconds to show up.',
    ],
    portalLink: 'Open the portal',
  },
  cancelled: {
    title: 'No card was added',
    body: [
      'You left the card page before adding a card. Nothing was charged and nothing changed.',
      'To try again, go back to your terminal and ask for a new link. The old one may still work until it expires.',
    ],
    portalLink: 'Add a card in the portal instead',
  },
  unknown: {
    title: 'Nothing to do here',
    body: [
      'This page confirms a card was added from the terminal. If you were adding a card, go back to your terminal to check whether it worked.',
    ],
    portalLink: 'Open the portal',
  },
};

export default function CardAddedPage() {
  const { outcome, signedIn } = useLoaderData<typeof loader>();
  const copy = COPY[outcome];

  return (
    <BlankLayout>
      <Card className="bg-card text-foreground z-10 w-full max-w-full p-3 sm:max-w-sm sm:p-4 md:p-6 lg:p-8 xl:p-11">
        <CardContent className="p-0">
          <Title as="h2" level={4} weight="medium" className="mb-3 text-center">
            {copy.title}
          </Title>
          {copy.body.map((paragraph) => (
            <Text key={paragraph} as="p" weight="normal" className="mb-3 text-center leading-5">
              {paragraph}
            </Text>
          ))}
          {signedIn && (
            <div className="mt-6 text-center">
              <Link to={paths.home}>
                <Button type="secondary">{copy.portalLink}</Button>
              </Link>
            </div>
          )}
        </CardContent>
      </Card>
    </BlankLayout>
  );
}
