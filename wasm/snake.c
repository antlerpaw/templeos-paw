/*
 * snake.c -- TempleOS-paw Snake, WebAssembly language implementation.
 *
 * Freestanding C: no libc, no imports. The host (browser or Node) only
 * instantiates the module, calls the exports below and reads the state
 * buffer out of the exported linear memory ("memory").
 *
 * Board: 32 x 24 cells. Coordinates: x grows right, y grows down,
 * (0,0) is the top-left cell.
 *
 * Directions (set_dir argument):
 *   0 = up    ( 0,-1)
 *   1 = right (+1, 0)
 *   2 = down  ( 0,+1)
 *   3 = left  (-1, 0)
 * Reversing into the neck is refused. Direction changes are queued
 * (depth 4, one applied per step), so two quick turns inside one tick
 * cannot combine into a reversal either.
 *
 * Scoring:
 *   apple      +10 points, snake grows by 1
 *   sata andagi +50 points, snake grows by 2. A sata andagi bonus
 *               appears every 120 ticks (if none is on the board) and
 *               disappears after 60 ticks if not eaten.
 *
 * step() status codes:
 *   0 = moved, nothing eaten
 *   1 = game over (wall, self, or board completely filled); further
 *       step() calls keep returning 1 and change nothing
 *   2 = paused, nothing moved
 *   3 = ate an apple this tick
 *   4 = ate a sata andagi this tick
 *
 * State buffer layout (get_state_ptr(), all fields little-endian i32):
 *   offset  field
 *        0  magic        0x4B414E53 ("SNAK" as little-endian bytes)
 *        4  version      1
 *        8  width        32
 *       12  height       24
 *       16  score
 *       20  length       number of valid cells that follow the header
 *       24  dir          current direction, 0..3 as above
 *       28  game_over    0 or 1
 *       32  paused       0 or 1
 *       36  tick         steps taken since init()
 *       40  apple_x      -1 when there is no apple (board full)
 *       44  apple_y
 *       48  sata_x       -1 when no sata andagi is on the board
 *       52  sata_y
 *       56  sata_ttl     ticks left before the sata andagi vanishes
 *       60  apples_eaten
 *       64  won          1 when the snake fills the whole board
 *       68  growth_pending  segments still to grow
 *       72  sata_eaten
 *       76  reserved     0
 *       80  cells[length]  head first; each cell is one i32 packed as
 *                          x | (y << 16)
 * The buffer is 80 + 32*24*4 = 3152 bytes. It is rewritten in place on
 * every state change, so a host may keep the pointer from
 * get_state_ptr() and re-read it after each step() (re-acquire the
 * memory view if memory ever grows; this module never grows it).
 *
 * Debug exports (for tests / hosts, not gameplay):
 *   debug_set_apple(x, y), debug_set_sata(x, y, ttl),
 *   debug_set_tick(tick). They return 1 on success, 0 if refused
 *   (out of bounds or on top of the snake).
 */

#define WIDTH 32
#define HEIGHT 24
#define MAX_LENGTH (WIDTH * HEIGHT)
#define HEADER_BYTES 80
#define STATE_MAGIC 0x4B414E53u
#define STATE_VERSION 1

#define DIR_UP 0
#define DIR_RIGHT 1
#define DIR_DOWN 2
#define DIR_LEFT 3

#define STATUS_OK 0
#define STATUS_GAME_OVER 1
#define STATUS_PAUSED 2
#define STATUS_ATE_APPLE 3
#define STATUS_ATE_SATA 4

#define APPLE_SCORE 10
#define SATA_SCORE 50
#define SATA_PERIOD_TICKS 120
#define SATA_TTL_TICKS 60
#define INITIAL_LENGTH 4
#define DIR_QUEUE_CAPACITY 4

typedef unsigned int u32;
typedef int i32;

/* The state buffer lives in linear memory; hosts read it directly. */
static i32 state_buf[HEADER_BYTES / 4 + MAX_LENGTH];

/* Snake body, head first, packed x | (y << 16). Mirrored into
 * state_buf after every change by sync_state(). */
static i32 cells[MAX_LENGTH];

static u32 rng_state;
static i32 score;
static i32 length;
static i32 dir;
static i32 game_over;
static i32 won;
static i32 paused;
static i32 tick_count;
static i32 apple_x, apple_y;
static i32 sata_x, sata_y, sata_ttl;
static i32 apples_eaten, sata_eaten;
static i32 growth_pending;
static i32 dir_queue[DIR_QUEUE_CAPACITY];
static i32 dir_queue_head; /* index of oldest queued direction */
static i32 dir_queue_len;

/* --- tiny freestanding helpers (compiler may also emit calls to
 *     memcpy/memset for aggregate copies, so provide them) --- */
void *memcpy(void *dst, const void *src, unsigned long n) {
  unsigned char *d = (unsigned char *)dst;
  const unsigned char *s = (const unsigned char *)src;
  for (unsigned long i = 0; i < n; i++) d[i] = s[i];
  return dst;
}
void *memset(void *dst, int v, unsigned long n) {
  unsigned char *d = (unsigned char *)dst;
  for (unsigned long i = 0; i < n; i++) d[i] = (unsigned char)v;
  return dst;
}

static i32 pack(i32 x, i32 y) { return x | (y << 16); }
static i32 cell_x(i32 c) { return c & 0xFFFF; }
static i32 cell_y(i32 c) { return (c >> 16) & 0xFFFF; }

/* xorshift32: tiny, deterministic for a given seed. */
static u32 rng_next(void) {
  u32 x = rng_state;
  x ^= x << 13;
  x ^= x >> 17;
  x ^= x << 5;
  rng_state = x;
  return x;
}

static int on_snake(i32 x, i32 y) {
  for (i32 i = 0; i < length; i++)
    if (cell_x(cells[i]) == x && cell_y(cells[i]) == y) return 1;
  return 0;
}

/* Pick a random empty cell (not on the snake, not on the other food).
 * Returns 1 and writes the out params, or 0 if the board is full. */
static int random_empty_cell(i32 other_x, i32 other_y, i32 *out_x,
                             i32 *out_y) {
  if (length >= MAX_LENGTH) return 0;
  for (int attempt = 0; attempt < 1024; attempt++) {
    i32 x = (i32)(rng_next() % (u32)WIDTH);
    i32 y = (i32)(rng_next() % (u32)HEIGHT);
    if (!on_snake(x, y) && !(x == other_x && y == other_y)) {
      *out_x = x;
      *out_y = y;
      return 1;
    }
  }
  /* Nearly full board: deterministic scan for the first free cell. */
  for (i32 y = 0; y < HEIGHT; y++)
    for (i32 x = 0; x < WIDTH; x++)
      if (!on_snake(x, y) && !(x == other_x && y == other_y)) {
        *out_x = x;
        *out_y = y;
        return 1;
      }
  return 0;
}

static void place_apple(void) {
  if (!random_empty_cell(sata_x, sata_y, &apple_x, &apple_y)) {
    apple_x = -1;
    apple_y = -1;
  }
}

static void place_sata(void) {
  if (random_empty_cell(apple_x, apple_y, &sata_x, &sata_y)) {
    sata_ttl = SATA_TTL_TICKS;
  } else {
    sata_x = -1;
    sata_y = -1;
    sata_ttl = 0;
  }
}

static void sync_state(void) {
  state_buf[0] = (i32)STATE_MAGIC;
  state_buf[1] = STATE_VERSION;
  state_buf[2] = WIDTH;
  state_buf[3] = HEIGHT;
  state_buf[4] = score;
  state_buf[5] = length;
  state_buf[6] = dir;
  state_buf[7] = game_over;
  state_buf[8] = paused;
  state_buf[9] = tick_count;
  state_buf[10] = apple_x;
  state_buf[11] = apple_y;
  state_buf[12] = sata_x;
  state_buf[13] = sata_y;
  state_buf[14] = sata_ttl;
  state_buf[15] = apples_eaten;
  state_buf[16] = won;
  state_buf[17] = growth_pending;
  state_buf[18] = sata_eaten;
  state_buf[19] = 0; /* reserved */
  for (i32 i = 0; i < length; i++) state_buf[HEADER_BYTES / 4 + i] = cells[i];
}

/* --- exports --- */

void init(u32 seed) {
  rng_state = seed ? seed : 0x9E3779B9u;
  /* Warm the generator up a little so small seeds diverge. */
  for (int i = 0; i < 8; i++) (void)rng_next();

  score = 0;
  length = INITIAL_LENGTH;
  dir = DIR_RIGHT;
  game_over = 0;
  won = 0;
  paused = 0;
  tick_count = 0;
  apples_eaten = 0;
  sata_eaten = 0;
  growth_pending = 0;
  dir_queue_head = 0;
  dir_queue_len = 0;
  sata_x = -1;
  sata_y = -1;
  sata_ttl = 0;

  i32 head_x = WIDTH / 2;
  i32 head_y = HEIGHT / 2;
  for (i32 i = 0; i < length; i++) cells[i] = pack(head_x - i, head_y);

  place_apple();
  sync_state();
}

void set_dir(i32 new_dir) {
  if (new_dir < 0 || new_dir > 3 || game_over) return;
  /* Validate against the last queued turn (or the current heading),
   * so queued turns can never combine into a reversal. */
  i32 last = dir;
  if (dir_queue_len > 0)
    last = dir_queue[(dir_queue_head + dir_queue_len - 1) %
                     DIR_QUEUE_CAPACITY];
  if (new_dir == last) return;            /* already heading that way */
  if (new_dir == ((last + 2) & 3)) return; /* no reversing */
  if (dir_queue_len >= DIR_QUEUE_CAPACITY) return;
  dir_queue[(dir_queue_head + dir_queue_len) % DIR_QUEUE_CAPACITY] = new_dir;
  dir_queue_len++;
}

i32 step(void) {
  if (game_over) return STATUS_GAME_OVER;
  if (paused) return STATUS_PAUSED;

  if (dir_queue_len > 0) {
    dir = dir_queue[dir_queue_head];
    dir_queue_head = (dir_queue_head + 1) % DIR_QUEUE_CAPACITY;
    dir_queue_len--;
  }

  static const i32 dx[4] = {0, 1, 0, -1};
  static const i32 dy[4] = {-1, 0, 1, 0};
  i32 nx = cell_x(cells[0]) + dx[dir];
  i32 ny = cell_y(cells[0]) + dy[dir];
  tick_count++;

  /* Wall collision: the snake does not move on the fatal tick. */
  if (nx < 0 || nx >= WIDTH || ny < 0 || ny >= HEIGHT) {
    game_over = 1;
    sync_state();
    return STATUS_GAME_OVER;
  }

  int eats_apple = (nx == apple_x && ny == apple_y);
  int eats_sata = (sata_x >= 0 && nx == sata_x && ny == sata_y);
  if (eats_apple) growth_pending += 1;
  if (eats_sata) growth_pending += 2;

  /* Self collision. The tail cell is free to move into when it is
   * about to vacate (i.e. the snake is not growing this tick). */
  i32 body_to_check = (growth_pending > 0) ? length : length - 1;
  for (i32 i = 0; i < body_to_check; i++) {
    if (cell_x(cells[i]) == nx && cell_y(cells[i]) == ny) {
      game_over = 1;
      sync_state();
      return STATUS_GAME_OVER;
    }
  }

  /* Move: shift the body towards the tail, then place the new head.
   * Growing keeps the old tail, so length increases by one. */
  i32 new_length = length;
  if (growth_pending > 0 && length < MAX_LENGTH) {
    new_length = length + 1;
    growth_pending--;
  }
  for (i32 i = new_length - 1; i > 0; i--) cells[i] = cells[i - 1];
  cells[0] = pack(nx, ny);
  length = new_length;

  i32 status = STATUS_OK;
  if (eats_apple) {
    score += APPLE_SCORE;
    apples_eaten++;
    status = STATUS_ATE_APPLE;
    place_apple();
  }
  if (eats_sata) {
    score += SATA_SCORE;
    sata_eaten++;
    status = STATUS_ATE_SATA;
    sata_x = -1;
    sata_y = -1;
    sata_ttl = 0;
  }

  /* Sata andagi lifetime / periodic appearance. */
  if (sata_x >= 0) {
    if (--sata_ttl <= 0) {
      sata_x = -1;
      sata_y = -1;
      sata_ttl = 0;
    }
  } else if (tick_count % SATA_PERIOD_TICKS == 0) {
    place_sata();
  }

  if (length >= MAX_LENGTH) {
    won = 1;
    game_over = 1;
    sync_state();
    return STATUS_GAME_OVER;
  }

  sync_state();
  return status;
}

void set_paused(i32 p) {
  paused = p ? 1 : 0;
  sync_state();
}

i32 toggle_pause(void) {
  paused = paused ? 0 : 1;
  sync_state();
  return paused;
}

i32 get_score(void) { return score; }
i32 get_length(void) { return length; }
i32 get_width(void) { return WIDTH; }
i32 get_height(void) { return HEIGHT; }
i32 is_game_over(void) { return game_over; }
i32 is_paused(void) { return paused; }
i32 get_tick(void) { return tick_count; }
i32 get_state_ptr(void) { return (i32)(unsigned long)state_buf; }

/* --- debug exports (tests / hosts; not part of gameplay) --- */

i32 debug_set_apple(i32 x, i32 y) {
  if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) return 0;
  if (on_snake(x, y)) return 0;
  if (x == sata_x && y == sata_y) return 0;
  apple_x = x;
  apple_y = y;
  sync_state();
  return 1;
}

i32 debug_set_sata(i32 x, i32 y, i32 ttl) {
  if (x < 0 || x >= WIDTH || y < 0 || y >= HEIGHT) return 0;
  if (on_snake(x, y)) return 0;
  if (x == apple_x && y == apple_y) return 0;
  sata_x = x;
  sata_y = y;
  sata_ttl = ttl > 0 ? ttl : SATA_TTL_TICKS;
  sync_state();
  return 1;
}

void debug_set_tick(i32 t) {
  tick_count = t < 0 ? 0 : t;
  sync_state();
}
