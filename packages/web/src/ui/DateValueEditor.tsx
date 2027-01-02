import { DateInput, type DateInputProps } from './DateInput';

/**
 * `<DateValueEditor>`: thin wrapper around the existing
 * `<DateInput>` that hides the embedded surety picker by default.
 *
 * The person edit page embeds DateValueEditor inside a
 * `<ConclusionCard>` whose footer already has a `<SuretyControl>`. Showing
 * two surety pickers would be confusing; passing `hideSuretyPicker: true`
 * (the default for this wrapper) suppresses the inner one.
 *
 * For all other DateValue-editing needs (relations qualifiers,
 * future Source date_published editors, etc.), import this wrapper rather
 * than DateInput directly. The person edit page is the canonical caller.
 *
 * The wrapper does NOT re-implement precision/value logic — DateInput
 * remains the single source of truth for the DateValue shape contract
 * (mirrors date-value.schema.json exactly).
 */
export type DateValueEditorProps = Omit<DateInputProps, 'hideSuretyPicker'>;

export function DateValueEditor(props: DateValueEditorProps) {
  return <DateInput {...props} hideSuretyPicker={true} />;
}
