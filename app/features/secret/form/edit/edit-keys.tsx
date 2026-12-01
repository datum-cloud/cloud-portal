import { EditKeyValueDialog, EditKeyValueDialogRef } from './edit-key-value-dialog';
import { useConfirmationDialog } from '@/components/confirmation-dialog/confirmation-dialog.provider';
import { showMutationErrorToast } from '@/components/error/mutation-error-toast';
import {
  KeysFormDialog,
  VariablesFormDialogRef,
} from '@/features/secret/form/keys/keys-form-dialog';
import { type Secret, useUpdateSecret } from '@/resources/secrets';
import { Button } from '@datum-cloud/datum-ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@datum-cloud/datum-ui/card';
import { Icon } from '@datum-cloud/datum-ui/icons';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@datum-cloud/datum-ui/table';
import { toast } from '@datum-cloud/datum-ui/toast';
import { PencilIcon, PlusIcon, Trash2 } from 'lucide-react';
import { useRef } from 'react';
import { useParams } from 'react-router';

export const EditSecretKeys = ({
  secret,
  readOnly = false,
}: {
  secret?: Secret;
  readOnly?: boolean;
}) => {
  const { confirm } = useConfirmationDialog();
  const { projectId, secretId } = useParams();

  const variablesFormDialogRef = useRef<VariablesFormDialogRef>(null!);
  const editKeyValueDialogRef = useRef<EditKeyValueDialogRef>(null!);

  // Use secretId from URL params to ensure query key matches useSecret in overview
  const updateSecretMutation = useUpdateSecret(projectId ?? '', secretId ?? '', {
    onSuccess: () => {
      toast.success('Key', {
        description: 'Key has been deleted successfully',
      });
    },
    onError: (error) =>
      showMutationErrorToast(error, {
        fallbackTitle: 'Key',
        fallbackDescription: error.message || 'An error occurred while deleting the key',
        scope: 'project',
        projectId,
      }),
  });

  const deleteSecret = async (variable: string) => {
    await confirm({
      title: 'Delete Key',
      description: (
        <span>
          Are you sure you want to delete&nbsp;
          <strong>{variable}</strong>?
        </span>
      ),
      submitText: 'Delete',
      cancelText: 'Cancel',
      variant: 'destructive',
      showConfirmInput: false,
      onSubmit: async () => {
        await updateSecretMutation.mutateAsync({
          data: {
            [variable]: null,
          },
        });
      },
    });
  };

  return (
    <>
      <Card size="sm" sectioned className="overflow-hidden">
        <CardHeader size="sm" bordered>
          <CardTitle className="text-sm">Key-value pairs</CardTitle>
          {!readOnly && (
            <CardAction>
              <Button
                icon={<Icon icon={PlusIcon} size={12} />}
                type="secondary"
                theme="outline"
                size="xs"
                onClick={() => variablesFormDialogRef.current?.show()}>
                Add
              </Button>
            </CardAction>
          )}
        </CardHeader>

        <CardContent padding="none">
          <div className="flex max-w-full flex-col overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="bg-background text-foreground h-8 border-r px-4 py-3 font-medium transition-all dark:bg-white/2 dark:hover:bg-white/5">
                    Key
                  </TableHead>
                  <TableHead className="bg-background text-foreground h-8 w-[100px] border-r px-4 py-3 font-medium transition-all dark:bg-white/2 dark:hover:bg-white/5"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {secret?.data?.map((variable) => (
                  <TableRow
                    key={variable}
                    className="bg-table-cell hover:bg-table-cell-hover relative transition-colors">
                    <TableCell className="px-4 py-2.5">{variable}</TableCell>
                    <TableCell className="w-[100px] px-4 py-2.5">
                      {!readOnly && (
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            type="quaternary"
                            theme="borderless"
                            size="icon"
                            aria-label={`Edit ${variable}`}
                            onClick={() => editKeyValueDialogRef.current?.show(variable)}
                            className="size-6 border">
                            <Icon icon={PencilIcon} className="size-3.5" aria-hidden />
                          </Button>
                          <Button
                            type="quaternary"
                            theme="borderless"
                            size="icon"
                            aria-label={`Delete ${variable}`}
                            onClick={() => deleteSecret(variable)}
                            className="size-6 border">
                            <Icon icon={Trash2} className="size-3.5" aria-hidden />
                          </Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
      <KeysFormDialog ref={variablesFormDialogRef} projectId={projectId} secretId={secretId} />
      <EditKeyValueDialog ref={editKeyValueDialogRef} projectId={projectId} secretId={secretId} />
    </>
  );
};
