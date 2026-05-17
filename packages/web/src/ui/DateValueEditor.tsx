import { DateInput, type DateInputProps } from './DateInput';

/**
 * Story 12.5 AC6 — `<DateValueEditor>`: thin wrapper around the existing
 * Story 5.2 `<DateInput>` that hides the embedded surety picker by default.
 *
 * The Story 12.5 edit page embeds DateValueEditor inside a
 * `<ConclusionCard>` whose footer already has a `<SuretyControl>`. Showing
 * two surety pickers would be confusing; passing `hideSuretyPicker: true`
 * (the default for this wrapper) suppresses the inner one.
 *
 * For all other DateValue-editing needs (Story 12.6 relations qualifiers,
 * future Source date_published editors, etc.), import this wrapper rather
 * than DateInput directly. Story 12.5 is the canonical caller and
 * established this convention.
 *
 * The wrapper does NOT re-implement precision/value logic — DateInput
 * remains the single source of truth for the DateValue shape contract
 * (mirrors date-value.schema.json exactly per the Story 5.2 docs).
 */
export type DateValueEditorProps = Omit<DateInputProps, 'hideSuretyPicker'>;

export function DateValueEditor(props: DateValueEditorProps) {
  return <DateInput {...props} hideSuretyPicker={true} />;
}
