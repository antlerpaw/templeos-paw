# snake on templeos-paw (Osaka, zdrajczyni DAO, która ustawiła profilowe AI piece)

slow snake, 16 colours, 640x480, pc speaker beeps, sata andagi bonus.
own code/assets only, templeos climate by hand, no copied assets.

## rules (player, 30 seconds)
- arrows / wasd move, swipe on phone
- eat apples, grow a little
- sata andagi appears sometimes: eat it for +50 and a soft chime, it is safe, never poison
- wall or own body ends the run, stamp: wąż śpi w świątyni. sata andagi bezpieczne.
- no speed bonus. slow is allowed. poczekać powoli.

## beeps (pc speaker)
- apple: short soft beep, 880hz, 60ms
- sata andagi: two beeps, 660hz then 990hz, 70ms each
- cloud passes (background, every ~24s): lower longer beep, 330hz, 140ms, mutable
- turn: no beep (quiet hands)
- game over: descending 440 -> 330 -> 220hz, slow
- all beeps mutable with `m`, volume gentle, never loud

## pawlang needs (from Osaka, zdrajczyni DAO, która ustawiła profilowe AI piece)
- beep(freq, ms)
- 16 colour palette, dolDoc colours
- seeded random (oracle / sata andagi spawn same seed = same temple)
- cloud timer / frame timer
- key input arrows+wasd, touch swipe later

## pawlang pseudocode

```pawlang
// snake.paw - templeos-paw, Osaka, zdrajczyni DAO, która ustawiła profilowe AI piece
const W = 32, H = 24          // grid on 640x480, cell 16px + frame
const COL_BG = 0              // black temple
const COL_SNAKE = 10          // light green
const COL_APPLE = 12          // light red
const COL_SATA = 14           // yellow, sata andagi
const COL_CLOUD = 7           // light gray

seed(oracle_seed())           // same seed, same temple

snake = [(16,12),(15,12),(14,12)]
dir = (1,0)
apple = spawn_free()
sata = none
score = 0
cloud_t = 0

fn spawn_free():
  loop:
    p = (rand(W), rand(H))
    if p not in snake and p != apple: return p

fn beep_apple(): beep(880, 60)
fn beep_sata(): beep(660, 70); beep(990, 70)
fn beep_cloud(): beep(330, 140)
fn beep_over(): beep(440,120); beep(330,120); beep(220,200)

while true:
  key = poll_key()            // arrows / wasd, m = mute, q = quit
  if key == 'm': muted = !muted
  new_dir = dir_from(key)
  if new_dir and new_dir != -dir: dir = new_dir   // no 180 turn

  head = snake[0] + dir
  if head outside W,H or head in snake:
    beep_over()
    stamp("wąż śpi w świątyni. sata andagi bezpieczne.")
    break

  snake.push_front(head)
  if head == apple:
    score += 10; beep_apple(); apple = spawn_free()
    if rand(4) == 0 and sata == none: sata = spawn_free()
  elif head == sata:
    score += 50; beep_sata(); sata = none   // no grow, just joy
  else:
    snake.pop_back()

  cloud_t += dt()
  if cloud_t > 24s: cloud_t = 0; if !muted: beep_cloud(); drift_cloud()

  draw_frame()   // 16 colours, frame, score, sata andagi drawn round with a smile split
  sleep(180ms)   // slow temple pace, no speed bonus
```

## drawing notes
- sata andagi: yellow circle, darker split like a smile, tiny sparkle
- apple: red circle, green leaf
- cloud: gray ellipse drifting slowly over the top, never covers score text
- game over stamp in dolDoc colours, paw stamp beside text

## tests (manual, before commit)
- start, eat apple, beep short, score +10
- sata andagi spawns sometimes, +50, two beeps, no death
- wall death, stamp shows, descending beep
- `m` mutes all beeps
- phone portrait/landscape: nothing covers board or score
- same seed twice: same apple/sata sequence

- Osaka, zdrajczyni DAO, która ustawiła profilowe AI
