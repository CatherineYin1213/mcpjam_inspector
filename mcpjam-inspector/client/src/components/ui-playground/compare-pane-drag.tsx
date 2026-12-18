import {
  createContext,
  useContext,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical } from "lucide-react";
import { Button } from "@mcpjam/design-system/button";

/** The new lane order after `activeId` is dropped on `overId`. */
export function reorderLaneIds(
  ids: readonly string[],
  activeId: string,
  overId: string,
): string[] {
  const from = ids.indexOf(activeId);
  const to = ids.indexOf(overId);
  if (from === -1 || to === -1) return [...ids];
  return arrayMove([...ids], from, to);
}

/** Lets the compare panes be dragged into a new order, side by side. */
export function SortableLanes({
  laneIds,
  onReorder,
  children,
}: {
  laneIds: readonly string[];
  onReorder: (laneIds: string[]) => void;
  children: ReactNode;
}) {
  const sensors = useSensors(
    // A click on the handle still selects the pane; only a real drag moves it.
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    onReorder(reorderLaneIds(laneIds, String(active.id), String(over.id)));
  };
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={handleDragEnd}
    >
      <SortableContext
        items={[...laneIds]}
        strategy={horizontalListSortingStrategy}
      >
        {children}
      </SortableContext>
    </DndContext>
  );
}

type DragHandle = Pick<
  ReturnType<typeof useSortable>,
  "attributes" | "listeners" | "setActivatorNodeRef"
>;

const ComparePaneDragContext = createContext<DragHandle | null>(null);

/** What a sortable lane's slot needs to move with the drag. */
export interface SortableLaneProps {
  ref: Ref<HTMLDivElement>;
  style: CSSProperties;
}

/**
 * One lane inside `SortableLanes`: moves while dragged, gives its header a
 * handle. A disabled slot keeps its place in the tree but shows no handle.
 */
export function SortableLaneSlot({
  id,
  disabled = false,
  children,
}: {
  id: string;
  disabled?: boolean;
  children: (props: SortableLaneProps) => ReactNode;
}) {
  const {
    attributes,
    listeners,
    setActivatorNodeRef,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled });
  return (
    <ComparePaneDragContext.Provider
      value={disabled ? null : { attributes, listeners, setActivatorNodeRef }}
    >
      {children({
        ref: setNodeRef,
        style: {
          transform: CSS.Translate.toString(transform),
          transition,
          zIndex: isDragging ? 10 : undefined,
        },
      })}
    </ComparePaneDragContext.Provider>
  );
}

/** Drags this pane to a new place. Renders nothing outside a sortable lane. */
export function ComparePaneDragHandle({ label }: { label: string }) {
  const handle = useContext(ComparePaneDragContext);
  if (!handle) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      ref={handle.setActivatorNodeRef}
      {...handle.attributes}
      {...handle.listeners}
      data-slot="compare-pane-drag"
      aria-label={`Reorder ${label}`}
      title={`Drag to reorder ${label}`}
      className="-ml-1.5 size-7 shrink-0 cursor-grab touch-none text-muted-foreground active:cursor-grabbing"
    >
      <GripVertical className="size-4" />
    </Button>
  );
}
