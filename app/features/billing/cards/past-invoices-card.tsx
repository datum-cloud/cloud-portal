import { TableSearch } from '@/components/table';
import type { PastInvoiceRow, PastInvoiceStatus } from '@/features/billing/types';
import { Badge } from '@datum-cloud/datum-ui/badge';
import { Button } from '@datum-cloud/datum-ui/button';
import { Card, CardContent, CardFooter, CardHeader } from '@datum-cloud/datum-ui/card';
import { EmptyContent } from '@datum-cloud/datum-ui/empty-content';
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
import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  ChevronsUpDownIcon,
  ExternalLinkIcon,
} from 'lucide-react';
import { useMemo, useState } from 'react';

// Preserve the inset that the (now removed) leading checkbox column used to
// give us — the first/last cells of every row line up with the card padding.
const ROW_INSET =
  '[&_th:first-child]:pl-5 [&_th:last-child]:pr-5 [&_td:first-child]:pl-5 [&_td:last-child]:pr-5';

// Vertical dividers between header cells (skip the trailing actions column).
const HEADER_DIVIDERS = '[&_th:not(:last-child)]:border-r [&_th]:border-border';

/** Matches CardList / DataTable loading skeleton row count defaults. */
const DEFAULT_PAGE_SIZE = 5;

const statusBadge: Record<
  PastInvoiceStatus,
  { label: string; type: 'success' | 'warning' | 'danger' | 'muted' }
> = {
  paid: { label: 'Paid', type: 'success' },
  open: { label: 'Open', type: 'warning' },
  pastDue: { label: 'Past due', type: 'danger' },
  void: { label: 'Void', type: 'muted' },
};

type SortColumn = 'date' | 'amount' | 'invoiceNumber' | 'status';
type SortDirection = 'asc' | 'desc';

// Comparable representation of each sortable column.
const sortAccessors: Record<SortColumn, (invoice: PastInvoiceRow) => number | string> = {
  date: (invoice) => {
    const time = Date.parse(invoice.date);
    return Number.isNaN(time) ? invoice.date : time;
  },
  amount: (invoice) => Number.parseFloat(invoice.amount.replace(/[^0-9.-]/g, '')) || 0,
  invoiceNumber: (invoice) => invoice.invoiceNumber,
  status: (invoice) => invoice.status,
};

const matchesSearch = (invoice: PastInvoiceRow, query: string): boolean => {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const statusLabel = statusBadge[invoice.status].label.toLowerCase();
  return (
    invoice.date.toLowerCase().includes(q) ||
    invoice.amount.toLowerCase().includes(q) ||
    invoice.invoiceNumber.toLowerCase().includes(q) ||
    invoice.status.toLowerCase().includes(q) ||
    statusLabel.includes(q)
  );
};

interface SortableHeadProps {
  column: SortColumn;
  label: string;
  sort: { column: SortColumn; direction: SortDirection } | null;
  onSort: (column: SortColumn) => void;
}

const SortableHead = ({ column, label, sort, onSort }: SortableHeadProps) => {
  const isActive = sort?.column === column;
  const SortIcon = !isActive
    ? ChevronsUpDownIcon
    : sort.direction === 'asc'
      ? ChevronUpIcon
      : ChevronDownIcon;

  return (
    <TableHead className="text-foreground text-xs font-medium">
      <button
        type="button"
        onClick={() => onSort(column)}
        aria-sort={isActive ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
        className="hover:text-foreground/80 flex w-full items-center gap-1.5 text-left transition-colors">
        <span>{label}</span>
        <Icon
          icon={SortIcon}
          className={cn('size-3.5', isActive ? 'text-foreground' : 'text-muted-foreground')}
        />
      </button>
    </TableHead>
  );
};

/** Opens the invoice's page in Stripe, where it can be read, downloaded or paid. */
const openInvoice = (invoice: PastInvoiceRow) => {
  if (!invoice.url) return;
  window.open(invoice.url, '_blank', 'noopener,noreferrer');
};

interface PastInvoicesCardProps {
  invoices: PastInvoiceRow[];
  pageSize?: number;
}

/**
 * The account's invoices. Clicking one opens it in Stripe, to read it,
 * download its PDF or pay it.
 */
export const PastInvoicesCard = ({
  invoices,
  pageSize = DEFAULT_PAGE_SIZE,
}: PastInvoicesCardProps) => {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<{ column: SortColumn; direction: SortDirection } | null>({
    column: 'date',
    direction: 'desc',
  });

  const handleSort = (column: SortColumn) => {
    setSort((prev) => {
      if (prev?.column !== column) return { column, direction: 'asc' };
      if (prev.direction === 'asc') return { column, direction: 'desc' };
      return null;
    });
    setPage(1);
  };

  const handleSearchChange = (value: string) => {
    setSearch(value);
    setPage(1);
  };

  const hasActiveSearch = search.trim().length > 0;

  const filteredInvoices = useMemo(
    () => invoices.filter((invoice) => matchesSearch(invoice, search)),
    [invoices, search]
  );

  const sortedInvoices = useMemo(() => {
    if (!sort) return filteredInvoices;
    const accessor = sortAccessors[sort.column];
    const multiplier = sort.direction === 'asc' ? 1 : -1;
    return [...filteredInvoices].sort((a, b) => {
      const av = accessor(a);
      const bv = accessor(b);
      if (av < bv) return -1 * multiplier;
      if (av > bv) return 1 * multiplier;
      return 0;
    });
  }, [filteredInvoices, sort]);

  const totalPages = Math.max(1, Math.ceil(sortedInvoices.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, sortedInvoices.length);

  const visibleInvoices = useMemo(
    () => sortedInvoices.slice(startIndex, endIndex),
    [sortedInvoices, startIndex, endIndex]
  );

  // Mirror Table.Client: when the source list is empty and nothing is
  // filtered, replace the whole table chrome with a standalone EmptyContent.
  if (invoices.length === 0 && !hasActiveSearch) {
    return (
      <EmptyContent
        title="no invoices yet"
        subtitle="Invoices will appear here once issued."
        className="w-full"
      />
    );
  }

  const searchMiss = hasActiveSearch && sortedInvoices.length === 0;

  return (
    <Card size="sm" sectioned className="overflow-hidden">
      <CardHeader size="sm" bordered className="flex flex-row items-center py-3">
        <TableSearch
          value={search}
          onChange={handleSearchChange}
          placeholder="Search invoices…"
          className="md:max-w-xs md:min-w-0"
        />
      </CardHeader>
      <CardContent padding="none">
        {searchMiss ? (
          <EmptyContent
            title="try adjusting your search or filters"
            className="w-full rounded-none border-0"
          />
        ) : (
          <Table className={cn(ROW_INSET, HEADER_DIVIDERS)}>
            <TableHeader>
              <TableRow className="bg-background hover:bg-background">
                <SortableHead column="date" label="Date" sort={sort} onSort={handleSort} />
                <SortableHead column="amount" label="Amount" sort={sort} onSort={handleSort} />
                <SortableHead
                  column="invoiceNumber"
                  label="Invoice Number"
                  sort={sort}
                  onSort={handleSort}
                />
                <SortableHead column="status" label="Status" sort={sort} onSort={handleSort} />
                <TableHead className="w-20" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleInvoices.map((invoice) => {
                const badge = statusBadge[invoice.status];
                const canOpen = Boolean(invoice.url);
                return (
                  <TableRow
                    key={invoice.id}
                    className={cn(canOpen && 'cursor-pointer')}
                    onClick={canOpen ? () => openInvoice(invoice) : undefined}>
                    <TableCell className="h-11 text-sm">{invoice.date}</TableCell>
                    <TableCell className="h-11 text-sm">
                      {invoice.amount}
                      {invoice.credit ? (
                        <Text
                          as="span"
                          size="xs"
                          textColor="muted"
                          className="ml-2 whitespace-nowrap">
                          {invoice.credit} paid by credit
                        </Text>
                      ) : null}
                    </TableCell>
                    <TableCell className="h-11 text-sm">{invoice.invoiceNumber}</TableCell>
                    <TableCell className="h-11">
                      <Badge type={badge.type} theme="light" className="text-5xs uppercase">
                        {badge.label}
                      </Badge>
                    </TableCell>
                    <TableCell className="h-11 w-20 text-right">
                      <Button
                        htmlType="button"
                        type="quaternary"
                        theme="outline"
                        size="xs"
                        disabled={!canOpen}
                        onClick={(event) => {
                          // The row opens it too; open it once.
                          event.stopPropagation();
                          openInvoice(invoice);
                        }}
                        aria-label={`View invoice ${invoice.invoiceNumber}`}
                        icon={<Icon icon={ExternalLinkIcon} className="size-3.5" />}
                        iconPosition="right">
                        View
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
      {!searchMiss && (
        <CardFooter
          bordered
          className="text-muted-foreground bg-background flex items-center justify-between py-3 text-xs">
          <span>
            Showing {sortedInvoices.length === 0 ? 0 : startIndex + 1} to {endIndex} out of{' '}
            {sortedInvoices.length} invoices
          </span>
          <div className="flex items-center gap-1">
            <Button
              htmlType="button"
              type="quaternary"
              theme="outline"
              size="xs"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Previous page"
              icon={<Icon icon={ChevronLeftIcon} className="size-3.5" />}
            />
            <Button
              htmlType="button"
              type="quaternary"
              theme="outline"
              size="xs"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              aria-label="Next page"
              icon={<Icon icon={ChevronRightIcon} className="size-3.5" />}
            />
          </div>
        </CardFooter>
      )}
    </Card>
  );
};
