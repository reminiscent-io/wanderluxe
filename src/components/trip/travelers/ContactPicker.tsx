import { useState } from "react";
import { ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from "@/components/ui/command";
import { cn } from "@/lib/utils";
import { pickBestName, type ConnectedContact } from "@/services/contactsService";

interface ContactPickerProps {
  /** Rendered in the order given; getConnectedContacts sorts by shared trips, then name. */
  contacts: ConnectedContact[];
  tripId: string;
  selectedKey: string | null;
  onPick: (contact: ConnectedContact) => void;
}

export default function ContactPicker({ contacts, tripId, selectedKey, onPick }: ContactPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const visible = contacts.filter((c) =>
    `${pickBestName(c)} ${c.email ?? c.known_email ?? ""}`.toLowerCase().includes(needle)
  );
  const selected = contacts.find((c) => c.key === selectedKey);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) setSearch("");
  };

  return (
    // modal: without it the parent dialog's scroll lock blocks scrolling this list
    <Popover open={open} onOpenChange={handleOpenChange} modal>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label="Pick from your contacts"
          className={cn("w-full justify-between font-normal", !selected && "text-muted-foreground")}
        >
          <span className="truncate">
            {selected ? pickBestName(selected) : "Someone you've traveled with"}
          </span>
          <ChevronsUpDown className="h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="z-[9999] w-[var(--radix-popover-trigger-width)] p-0"
        align="start"
      >
        {/* Filtered here: cmdk's own filter reorders the rows, which would undo the sort */}
        <Command shouldFilter={false}>
          <CommandInput placeholder="Search name or email" value={search} onValueChange={setSearch} />
          <CommandList className="max-h-[min(300px,45dvh)]">
            <CommandEmpty>No contacts match.</CommandEmpty>
            <CommandGroup heading="Most shared trips first">
              {visible.map((c) => {
                const name = pickBestName(c);
                const email = c.email ?? c.known_email;
                const onThisTrip = c.trip_ids.includes(tripId);
                return (
                  <CommandItem
                    key={c.key}
                    value={c.key}
                    disabled={onThisTrip}
                    onSelect={() => {
                      onPick(c);
                      setOpen(false);
                    }}
                    className="justify-between gap-3 py-2"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{name}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        {onThisTrip ? "Already on this trip" : email ?? "No email on file"}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {c.trips_count} shared {c.trips_count === 1 ? "trip" : "trips"}
                    </span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
