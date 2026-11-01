/**
 * Shared types for widgets contributed by modules.
 *
 * Kept in a standalone module (no framework imports) so both the core
 * dashboard and a module's widget renderers can depend on it without creating
 * an import cycle.
 */

export interface ModuleWidgetProps {
  /** Widget configuration as stored in the dashboard layout. */
  config: Record<string, unknown>;
  /** Resolved display title. */
  title: string;
  /** True while the dashboard is in edit mode. */
  editing: boolean;
  onRemove?: () => void;
  /** Props spread onto the drag handle element in edit mode. */
  dragHandleProps?: Record<string, unknown>;
}

export type ModuleWidgetComponent = React.ComponentType<ModuleWidgetProps>;
