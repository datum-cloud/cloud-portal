import { DateTime } from '@/components/date-time';
import { formatDiscountPercentage } from '@/features/billing/discounts';
import type { AccountService, ServiceGroup } from '@/features/billing/services';
import { Card, CardContent, CardFooter } from '@datum-cloud/datum-ui/card';
import { Icon } from '@datum-cloud/datum-ui/icons';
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
import { MapPinIcon } from 'lucide-react';
import type { ReactNode } from 'react';

// Line the first/last cells up with the card padding, as the other billing
// tables do.
const ROW_INSET =
  '[&_th:first-child]:pl-5 [&_th:last-child]:pr-5 [&_td:first-child]:pl-5 [&_td:last-child]:pr-5';

const HEADER_DIVIDERS = '[&_th:not(:last-child)]:border-r [&_th]:border-border';

/** A service's date. They're midnight UTC, so they're shown in UTC. */
function UtcDate({ date }: { date: string }) {
  return (
    <DateTime date={date} variant="absolute" format="MMM d, yyyy" timezone="UTC" tooltip={false} />
  );
}

function Muted({ children }: { children: ReactNode }) {
  return (
    <Text as="span" size="xs" textColor="muted">
      {children}
    </Text>
  );
}

/** What the service does next, and its last day when it renews until then. */
function Status({ service }: { service: AccountService }) {
  const { status, lastDay } = service;
  switch (status.kind) {
    case 'renews':
      return (
        <>
          <span>
            Renews <UtcDate date={status.date} />
          </span>
          {lastDay ? (
            <Muted>
              Last day <UtcDate date={lastDay} />
            </Muted>
          ) : null}
        </>
      );
    case 'starts':
      return (
        <span>
          Starts <UtcDate date={status.date} />
        </span>
      );
    case 'ends':
      return (
        <>
          <span>
            Ends <UtcDate date={status.date} />
          </span>
          <Muted>Won&apos;t renew</Muted>
        </>
      );
    case 'once':
      return (
        <>
          <span>Charged once</span>
          {status.date ? (
            <Muted>
              For <UtcDate date={status.date} />
            </Muted>
          ) : null}
        </>
      );
    default:
      return <span>Active</span>;
  }
}

/**
 * Billing's "Services" section: what the account has besides usage, such as
 * racks and power, by the city it's in, with what each costs and when it
 * renews or ends. Read-only; services are agreed with Datum, so changes go
 * through the customer's account manager.
 */
export const ServicesCard = ({ groups }: { groups: ServiceGroup[] }) => {
  // Cities only need saying when something's in one.
  const byLocation = groups.some((group) => group.location);
  return (
    <Card size="sm" sectioned className="overflow-hidden" data-e2e="services-card">
      <CardContent padding="none">
        <Table className={cn(ROW_INSET, HEADER_DIVIDERS)} data-e2e="services-list">
          <TableHeader>
            <TableRow className="bg-background hover:bg-background">
              <TableHead className="text-foreground w-[40%] text-xs font-medium">Service</TableHead>
              <TableHead className="text-foreground text-xs font-medium">Price</TableHead>
              <TableHead className="text-foreground w-44 text-xs font-medium">Renewal</TableHead>
            </TableRow>
          </TableHeader>
          {groups.map((group) => (
            <TableBody key={group.location ?? ''} data-e2e="services-group">
              {byLocation ? (
                <TableRow className="bg-muted/40 hover:bg-muted/40 border-t">
                  <TableHead scope="colgroup" colSpan={3} className="h-9">
                    <span className="flex items-center gap-1.5">
                      {group.location ? (
                        <Icon icon={MapPinIcon} className="text-muted-foreground size-3.5" />
                      ) : null}
                      <Text as="span" size="xs" weight="medium">
                        {group.location ?? 'Other services'}
                      </Text>
                    </span>
                  </TableHead>
                </TableRow>
              ) : null}
              {group.services.map((service) => (
                <TableRow key={service.key}>
                  <TableCell className="py-3 align-top text-sm whitespace-normal">
                    <div className="flex flex-col">
                      <span>{service.label}</span>
                      {service.quantity ? <Muted>{service.quantity}</Muted> : null}
                    </div>
                  </TableCell>
                  <TableCell className="py-3 align-top text-sm whitespace-normal">
                    <div className="flex flex-col">
                      <span>{service.amount}</span>
                      {service.discountPercentage > 0 ? (
                        <span>{formatDiscountPercentage(service.discountPercentage)} off</span>
                      ) : null}
                      {service.timing ? <Muted>{service.timing}</Muted> : null}
                    </div>
                  </TableCell>
                  <TableCell className="py-3 align-top text-sm whitespace-normal">
                    <div className="flex flex-col">
                      <Status service={service} />
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          ))}
        </Table>
      </CardContent>
      <CardFooter bordered className="text-muted-foreground bg-background py-3 text-xs">
        Prices are before discounts and taxes. To add, change or cancel a service, talk to your
        account manager.
      </CardFooter>
    </Card>
  );
};
