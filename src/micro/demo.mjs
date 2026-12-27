import { assemble } from "./assembler.mjs";
import { buildCartridge } from "./cartridge.mjs";

export const DEMO_SOURCE = `
        ORG $0000
start:
        DI
        LD SP, $FFFE
        LD A, $01
        LD [$D00F], A
        LD A, $00
        LD [$D010], A
        CALL clear_ram
        CALL setup_video
        CALL draw_title
        CALL setup_sprite
        LD A, $00
        LD [$8000], A
        LD [$8001], A
        LD A, $50
        LD [$8002], A
        LD A, $40
        LD [$8003], A
        LD A, $01
        LD [$8004], A
        LD A, $00
        LD [$8005], A
        EI
main_loop:
        HALT
        CALL update_player
        CALL update_counter
        CALL animate
        JR main_loop

clear_ram:
        LD HL, $8000
        LD BC, $0100
.clear_loop:
        LD A, $00
        LD [HL+], A
        DEC BC
        LD A, B
        OR A, C
        JR NZ, .clear_loop
        RET

setup_video:
        LD A, $10
        LD [$D000], A
        LD A, $8B
        LD [$D020], A
        LD A, $E4
        LD [$D026], A
        LD [$D027], A
        LD A, $00
        LD [$D022], A
        LD [$D023], A
        RET

draw_title:
        LD HL, title_text
        LD DE, $B800
        LD B, $0C
.title_loop:
        LD A, [HL+]
        LD [DE], A
        INC DE
        DJNZ .title_loop
        LD HL, subtitle_text
        LD DE, $B842
        LD B, $0E
.sub_loop:
        LD A, [HL+]
        LD [DE], A
        INC DE
        DJNZ .sub_loop
        RET

setup_sprite:
        LD HL, $C000
        LD A, $50
        LD [HL+], A
        LD A, $40
        LD [HL+], A
        LD A, $2A
        LD [HL+], A
        LD A, $00
        LD [HL+], A
        RET

update_player:
        LD A, [$D000]
        LD B, A
        LD A, [$8002]
        BIT 0, B
        JR NZ, .check_left
        INC A
.check_left:
        BIT 1, B
        JR NZ, .check_up
        DEC A
.check_up:
        LD [$8002], A
        LD A, [$8003]
        BIT 2, B
        JR NZ, .check_down
        DEC A
.check_down:
        BIT 3, B
        JR NZ, .store_sprite
        INC A
.store_sprite:
        LD [$8003], A
        LD [$C000], A
        LD A, [$8002]
        LD [$C001], A
        RET

update_counter:
        LD A, [$8000]
        INC A
        LD [$8000], A
        CP A, $3C
        JR NZ, .done
        LD A, $00
        LD [$8000], A
        LD A, [$8001]
        INC A
        LD [$8001], A
.done:
        RET

animate:
        LD A, [$8000]
        AND A, $07
        CP A, $00
        JR NZ, .done
        LD A, [$8005]
        XOR A, $01
        LD [$8005], A
        LD [$D022], A
.done:
        RET

title_text:
        DB "PAWMICRO-16!"
subtitle_text:
        DB "SATA ANDAGI   "
`;
export const COUNTER_SOURCE = `
        ORG $0000
start:
        LD SP, $FFFE
        LD A, $00
        LD B, $0A
loop:
        ADD A, B
        DJNZ loop
        LD [$8000], A
        HALT
        JR start
`;
export const FIB_SOURCE = `
        ORG $0000
start:
        LD SP, $FFFE
        LD A, $00
        LD B, $01
        LD C, $0C
        LD HL, $8000
loop:
        LD [HL+], A
        LD D, A
        ADD A, B
        LD B, D
        DEC C
        JR NZ, loop
        HALT
`;
export const BEEPER_SOURCE = `
        ORG $0000
start:
        LD SP, $FFFE
        LD A, $8C
        LD [$D043], A
        LD HL, notes
        LD B, $08
note_loop:
        LD A, [HL+]
        LD [$D041], A
        LD A, [HL+]
        OR A, $80
        LD [$D042], A
        CALL delay
        DJNZ note_loop
        HALT
delay:
        LD DE, $2000
.delay_loop:
        DEC DE
        LD A, D
        OR A, E
        JR NZ, .delay_loop
        RET
notes:
        DB $6D, $07, $7A, $07, $85, $07, $8F, $07
        DB $85, $07, $7A, $07, $6D, $07, $5A, $07
`;
export const IRQ_SOURCE = `
        ORG $0000
start:
        JP main
        DS $3D
vblank_irq:
        PUSH ALL
        LD A, [$8000]
        INC A
        LD [$8000], A
        POP ALL
        RETI
main:
        LD SP, $FFFE
        LD A, $01
        LD [$D010], A
        EI
wait_loop:
        HALT
        JR wait_loop
`;
export function buildDemo(options = {}) {
  const result = assemble(DEMO_SOURCE, { origin: 0 });
  const padded = new Uint8Array(0x8000);
  padded.set(result.bytes);
  const cart = buildCartridge(padded, {
    title: options.title ?? "PAWMICRO DEMO",
    author: "OSAKA",
    entry: 0,
    romBanks: 3,
  });
  return { source: DEMO_SOURCE, assembly: result, cartridge: cart, rom: padded };
}
export function buildProgram(source, options = {}) {
  const result = assemble(source, { origin: options.origin ?? 0 });
  return result;
}
export const DEMO_PROGRAMS = {
  demo: DEMO_SOURCE,
  counter: COUNTER_SOURCE,
  fib: FIB_SOURCE,
  beeper: BEEPER_SOURCE,
  irq: IRQ_SOURCE,
};
export function listDemoPrograms() {
  return Object.keys(DEMO_PROGRAMS);
}
