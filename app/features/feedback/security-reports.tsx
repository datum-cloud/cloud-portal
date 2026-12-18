import { AttachmentField, useAttachments } from './attachment-field';
import { SECURITY_PHASE_LABELS } from './labels';
import { DateTime } from '@/components/date-time';
import { toastApiError } from '@/components/error/toast-api-error';
import { useApp } from '@/providers/app.provider';
import {
  createSecurityReportSchema,
  useCreateFeedbackSecurityReport,
  useFeedbackSecurityReports,
  type CreateSecurityReportInput,
  type FeedbackSecurityReport,
} from '@/resources/feedback';
import { env } from '@/utils/env';
import { Badge } from '@datum-cloud/datum-ui/badge';
import { EmptyContent } from '@datum-cloud/datum-ui/empty-content';
import { Form } from '@datum-cloud/datum-ui/form';
import { Skeleton } from '@datum-cloud/datum-ui/skeleton';
import { toast } from '@datum-cloud/datum-ui/toast';
import { Text } from '@datum-cloud/datum-ui/typography';
import { Lock } from 'lucide-react';
import { useState } from 'react';

/**
 * Private reports to the Security Team: the form, and the person's own
 * reports with where each one is. A report never becomes a post and is never
 * compared with the roadmap.
 */
export function SecurityReports() {
  const reports = useFeedbackSecurityReports();
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <SecurityReportForm />
      <section className="space-y-3" aria-labelledby="security-reports-mine">
        <Text as="h2" size="base" weight="medium" id="security-reports-mine">
          Your reports
        </Text>
        {reports.isLoading ? (
          <Skeleton className="h-24 w-full rounded-lg" aria-busy />
        ) : reports.isLoadingError ? (
          <EmptyContent title="couldn't load your reports" className="w-full" />
        ) : reports.data?.length ? (
          <ul className="space-y-2">
            {reports.data.map((report) => (
              <ReportCard key={report.name} report={report} />
            ))}
          </ul>
        ) : (
          <EmptyContent title="you haven't filed any reports" className="w-full" />
        )}
      </section>
    </div>
  );
}

function SecurityReportForm() {
  const { organization } = useApp();
  // Remounts the form, clearing it, after a report is filed.
  const [formKey, setFormKey] = useState(0);
  const attachments = useAttachments();
  const createReport = useCreateFeedbackSecurityReport({
    onSuccess: () => {
      toast.success('Report filed', {
        description: 'It went straight to our Security Team. You can follow it on this page.',
      });
      setFormKey((key) => key + 1);
      attachments.clear();
    },
    onError: (error) => toastApiError(error, { title: 'Security report' }),
  });

  const handleSubmit = (input: CreateSecurityReportInput) => {
    createReport.mutate({
      input,
      files: attachments.files,
      context: {
        organization: organization?.name,
        clientVersion: env.public.version ? `cloud-portal@${env.public.version}` : undefined,
      },
    });
  };

  return (
    <section className="bg-background space-y-5 rounded-lg border p-6">
      <div className="space-y-1.5">
        <Text as="h2" size="base" weight="medium">
          Report a security problem
        </Text>
        <Text as="p" size="sm" textColor="muted" className="flex items-start gap-2">
          <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            This goes privately to Datum&apos;s Security Team. It is never made public. Don&apos;t
            paste passwords, tokens or other customers&apos; data: say where they are exposed
            instead.
          </span>
        </Text>
      </div>
      <Form.Root
        key={formKey}
        schema={createSecurityReportSchema}
        onSubmit={handleSubmit}
        className="space-y-5">
        <Form.Field name="title" label="Summary" required>
          <Form.Input placeholder="One line that says what the problem is" />
        </Form.Field>
        <Form.Field name="description" label="What is the problem?" required>
          <Form.Textarea rows={6} />
        </Form.Field>
        <Form.Field
          name="affected"
          label="What does it affect?"
          description="The part of Datum Cloud, e.g. connectors or sign-in.">
          <Form.Input />
        </Form.Field>
        <Form.Field name="stepsToReproduce" label="How can we see it happen?">
          <Form.Textarea rows={4} />
        </Form.Field>
        <Form.Field name="impact" label="What could someone do with it?">
          <Form.Textarea rows={3} />
        </Form.Field>
        <AttachmentField attachments={attachments} disabled={createReport.isPending} />
        <div className="flex justify-end">
          <Form.Submit loading={createReport.isPending} loadingText="Filing...">
            File report
          </Form.Submit>
        </div>
      </Form.Root>
    </section>
  );
}

function ReportCard({ report }: { report: FeedbackSecurityReport }) {
  const closed = report.phase === 'NotApplicable' || report.phase === 'Duplicate';
  return (
    <li className="bg-background space-y-2 rounded-lg border p-4">
      <div className="flex items-start justify-between gap-3">
        <Text as="p" size="sm" weight="medium">
          {report.title}
        </Text>
        <Badge
          type={closed ? 'quaternary' : 'secondary'}
          theme={closed ? 'outline' : 'light'}
          className="rounded-full whitespace-nowrap">
          {SECURITY_PHASE_LABELS[report.phase]}
        </Badge>
      </div>
      <Text as="p" size="xs" textColor="muted">
        {report.createdAt && (
          <>
            Filed <DateTime date={report.createdAt} format="MMM do, yyyy" />
          </>
        )}
        {report.severity ? ` · Severity: ${report.severity}` : ''}
      </Text>
      {report.reason && (
        <Text as="p" size="sm">
          {report.reason}
        </Text>
      )}
      {report.timeline.length > 0 && (
        <ol className="space-y-1 border-t pt-2">
          {report.timeline.map((entry) => (
            <li key={`${entry.phase}-${entry.at.toISOString()}`} className="text-xs">
              <span className="font-medium">{SECURITY_PHASE_LABELS[entry.phase]}</span>{' '}
              <span className="text-muted-foreground">
                <DateTime date={entry.at} format="MMM do, yyyy" />
                {entry.note ? ` · ${entry.note}` : ''}
              </span>
            </li>
          ))}
        </ol>
      )}
      {report.advisoryUrl && (
        <a
          href={report.advisoryUrl}
          target="_blank"
          rel="noreferrer"
          className="text-sm underline underline-offset-2">
          Read the advisory{report.cve ? ` (${report.cve})` : ''}
        </a>
      )}
    </li>
  );
}
