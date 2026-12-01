import { showMutationErrorToast } from '@/components/error/mutation-error-toast';
import { toSecretData, useUpdateSecret } from '@/resources/secrets';
import { Form } from '@datum-cloud/datum-ui/form';
import { toast } from '@datum-cloud/datum-ui/toast';
import { Text } from '@datum-cloud/datum-ui/typography';
import { useImperativeHandle, useRef, useState } from 'react';
import { z } from 'zod';

interface EditKeyValueDialogProps {
  projectId?: string;
  secretId?: string;
  onCancel?: () => void;
}

export interface EditKeyValueDialogRef {
  show: (id?: string) => Promise<boolean>;
}

const keyValueSchema = z.object({
  value: z.string({ error: 'Value is required' }).min(1, { message: 'Value is required' }),
});

export const EditKeyValueDialog = ({
  projectId,
  secretId,
  ref,
  onCancel,
}: EditKeyValueDialogProps & {
  ref: React.RefObject<EditKeyValueDialogRef>;
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const resolveRef = useRef<(value: boolean) => void>(null);
  const [keyId, setKeyId] = useState<string | undefined>();

  const updateSecretMutation = useUpdateSecret(projectId ?? '', secretId ?? '', {
    onSuccess: () => {
      resolveRef.current?.(false);
      setIsOpen(false);
      toast.success('Key', {
        description: `Key "${keyId}" has been updated successfully`,
      });
    },
    onError: (error) =>
      showMutationErrorToast(error, {
        fallbackTitle: 'Key',
        fallbackDescription: error.message || 'An error occurred while updating the key-value pair',
        scope: 'project',
        projectId,
      }),
  });

  useImperativeHandle(ref, () => ({
    show: (id?: string) => {
      setKeyId(id);
      setIsOpen(true);
      return new Promise<boolean>((resolve) => {
        resolveRef.current = resolve;
      });
    },
  }));

  const handleOpenChange = (open: boolean) => {
    if (!open) {
      resolveRef.current?.(false);
      onCancel?.();
    }
    setIsOpen(open);
  };

  const handleSubmit = async (data: z.infer<typeof keyValueSchema>) => {
    if (!keyId) {
      toast.error('Key', { description: 'No key was selected to update.' });
      return;
    }
    await updateSecretMutation.mutateAsync({
      data: toSecretData([{ key: keyId, value: data.value }]),
    });
  };

  return (
    <Form.Dialog
      key={isOpen ? `edit-${keyId}` : 'closed'}
      open={isOpen}
      onOpenChange={handleOpenChange}
      title="Edit Key-Value Pair"
      description="Enter a plain-text value. It is base64-encoded automatically."
      schema={keyValueSchema}
      defaultValues={{ value: '' }}
      onSubmit={handleSubmit}
      loading={updateSecretMutation.isPending}
      submitText="Save"
      submitTextLoading="Saving...">
      <div className="space-y-4 px-5">
        <div>
          <Text size="xs" weight="semibold" className="text-foreground/80">
            Key
          </Text>
          <Text as="p" className="mt-1">
            {keyId}
          </Text>
        </div>
        <Form.Field name="value" label="Value" required>
          <Form.Textarea placeholder="value" className="min-h-20" rows={1} />
        </Form.Field>
      </div>
    </Form.Dialog>
  );
};

EditKeyValueDialog.displayName = 'EditKeyValueDialog';
