import { DateTime } from '@/components/date-time';
import type { AccountCredit, AccountCreditState, CreditsSummary } from '@/features/billing/credits';
import { Card, CardContent } from '@datum-cloud/datum-ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@datum-cloud/datum-ui/table';
import { Text } from '@datum-cloud/datum-ui/typography';
import { cn } from '@datum-cloud/datum-ui/utils';

// Line the first/last cells up with the card padding, as the other billing
// tables do.
const ROW_INSET =
  '[&_th:first-child]:pl-5 [&_th:last-child]:pr-5 [&_td:first-child]:pl-5 [&_td:last-child]:pr-5';

const HEADER_DIVIDERS = '[&_th:not(:last-child)]:border-r [&_th]:border-border';

/** What a credit with nothing left says in place of an amount. */
const FINISHED: Record<Exclude<AccountCreditState, 'active'>, string> = {
  usedUp: 'Used up',
  expired: 'Expired',
  cancelled: 'Cancelled',
};

function CreditLeft({ credit }: { credit: AccountCredit }) {
  if (credit.state !== 'active' && !credit.paysLastInvoice) {
    return <span className="text-muted-foreground">{FINISHED[credit.state]}</span>;
  }
  return (
    <>
      {credit.left} <span className="text-muted-foreground">of {credit.amount}</span>
    </>
  );
}

/** The fine print under what a credit is for. */
function creditNote(credit: AccountCredit): string | undefined {
  if (credit.paysLastInvoice) return 'Still comes off the invoice for the month it expired in';
  if (credit.limited) return 'Only comes off some services';
  return undefined;
}

export interface CreditsCardProps {
  summary: CreditsSummary;
}

/**
 * The billing overview's "Credits": what's left, and each credit the account
 * was given. Read-only; staff give credits and billing takes them off invoices.
 */
export const CreditsCard = ({ summary }: CreditsCardProps) => (
  <Card size="sm" sectioned className="overflow-hidden" data-e2e="credits-card">
    <CardContent className="flex flex-col gap-1" data-e2e="credits-left">
      <Text as="span" size="xs" textColor="muted">
        Credit left
      </Text>
      <Text as="span" size="lg" weight="medium" className="tabular-nums">
        {summary.left}
      </Text>
    </CardContent>
    <CardContent padding="none" className="border-border border-t">
      <Table className={cn(ROW_INSET, HEADER_DIVIDERS)} data-e2e="credits-list">
        <TableHeader>
          <TableRow className="bg-background hover:bg-background">
            <TableHead className="text-foreground text-xs font-medium">Credit</TableHead>
            <TableHead className="text-foreground text-xs font-medium">Expires</TableHead>
            <TableHead className="text-foreground text-xs font-medium">Left</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {summary.credits.map((credit) => {
            const note = creditNote(credit);
            return (
              <TableRow key={credit.name}>
                <TableCell className="h-11 text-sm whitespace-normal">
                  {credit.description}
                  {note ? (
                    <Text as="p" size="xs" textColor="muted">
                      {note}
                    </Text>
                  ) : null}
                </TableCell>
                <TableCell className="h-11 text-sm whitespace-nowrap">
                  {credit.expiresAt ? (
                    <DateTime
                      date={credit.expiresAt}
                      variant="absolute"
                      format="MMM d, yyyy"
                      timezone="UTC"
                      tooltip={false}
                    />
                  ) : (
                    'Never'
                  )}
                </TableCell>
                <TableCell className="h-11 text-sm whitespace-nowrap tabular-nums">
                  <CreditLeft credit={credit} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </CardContent>
  </Card>
);
