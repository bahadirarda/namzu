/**
 * The names a `:word:` in the message box stands for. Written for this project: the Unicode names of
 * the emoji people reach for, shortened, plus the few short names everybody types (`smile`, `+1`).
 * Kept apart from the matching so that it is read only when a `:` word is typed.
 *
 * One entry is the emoji followed by its names; the order is the order suggestions are offered in.
 */

const ENTRIES = `
😄 smile|😀 grinning|😃 smiley|😁 grin|😆 laughing|😅 sweat_smile|🤣 rofl|😂 joy
🙂 slight_smile|🙃 upside_down|🫠 melting_face|😉 wink|😊 blush|😇 innocent|🥰 smiling_face_with_hearts
😍 heart_eyes|🤩 star_struck|😘 kissing_heart|😗 kissing|😋 yum|😛 tongue|😜 wink_tongue|🤪 zany_face
😝 squint_tongue|🤑 money_mouth|🤗 hug|🤭 hand_over_mouth|🤫 shush|🤔 thinking|🫡 salute|🤐 zipper_mouth
🤨 raised_eyebrow|😐 neutral_face|😑 expressionless|😶 no_mouth|😏 smirk|😒 unamused|🙄 eye_roll
😬 grimacing|🤥 lying_face|😌 relieved|😔 pensive|😪 sleepy|🤤 drooling|😴 sleeping|😷 mask
🤒 thermometer_face|🤕 head_bandage|🤢 nauseated|🤮 vomiting|🤧 sneezing|🥵 hot_face|🥶 cold_face
🥴 woozy|😵 dizzy_face|🤯 exploding_head|🤠 cowboy|🥳 partying_face|😎 sunglasses|🤓 nerd|🧐 monocle
😕 confused|😟 worried|🙁 slight_frown|😮 open_mouth|😯 hushed|😲 astonished|😳 flushed|🥺 pleading
🥹 holding_back_tears|😦 frowning|😧 anguished|😨 fearful|😰 anxious_sweat|😥 sad_relieved|😢 cry
😭 sob|😱 scream|😖 confounded|😣 persevere|😞 disappointed|😓 sweat|😩 weary|😫 tired_face|🥱 yawn
😤 triumph|😡 rage|😠 angry|🤬 cursing|😈 smiling_imp|👿 imp|💀 skull|💩 poop|🤡 clown|👻 ghost
👽 alien|👾 space_invader|🤖 robot|😺 smiley_cat|😸 smile_cat|😹 joy_cat|🙈 see_no_evil|🙉 hear_no_evil
🙊 speak_no_evil
👋 wave|🤚 raised_back_of_hand|✋ raised_hand|🖖 vulcan|👌 ok_hand|🤌 pinched_fingers|🤏 pinching_hand
✌️ v|🤞 crossed_fingers|🤟 love_you|🤘 metal|🤙 call_me|👈 point_left|👉 point_right|👆 point_up_2
👇 point_down|☝️ point_up|👍 thumbsup +1|👎 thumbsdown -1|✊ fist_raised|👊 punch|🤛 fist_left
🤜 fist_right|👏 clap|🙌 raised_hands|👐 open_hands|🤲 palms_up|🤝 handshake|🙏 pray|✍️ writing_hand
💪 muscle|🧠 brain|👀 eyes|👁️ eye|👅 tongue_out|👄 lips|🤷 shrug|🤦 facepalm|🙅 no_good|🙆 ok_person
💁 tipping_hand|🙋 raising_hand|🙇 bow|🧑‍💻 technologist|🕵️ detective|🧙 mage|🥷 ninja
❤️ heart|🧡 orange_heart|💛 yellow_heart|💚 green_heart|💙 blue_heart|💜 purple_heart|🖤 black_heart
🤍 white_heart|🤎 brown_heart|💔 broken_heart|❣️ heart_exclamation|💕 two_hearts|💞 revolving_hearts
💓 heartbeat|💗 heartpulse|💖 sparkling_heart|💘 cupid|💝 gift_heart|💯 100|💢 anger|💥 boom
💫 dizzy|💦 sweat_drops|💨 dash|💬 speech_balloon|💭 thought_balloon|💤 zzz
🐶 dog|🐱 cat|🐭 mouse|🐹 hamster|🐰 rabbit|🦊 fox|🐻 bear|🐼 panda|🐨 koala|🐯 tiger|🦁 lion
🐮 cow|🐷 pig|🐸 frog|🐵 monkey_face|🐔 chicken|🐧 penguin|🐦 bird|🦆 duck|🦅 eagle|🦉 owl|🐺 wolf
🐴 horse|🦄 unicorn|🐝 bee|🐛 bug|🦋 butterfly|🐌 snail|🐞 lady_beetle|🐜 ant|🕷️ spider|🐢 turtle
🐍 snake|🐙 octopus|🦀 crab|🐠 tropical_fish|🐟 fish|🐬 dolphin|🐳 whale|🦈 shark|🐘 elephant
🦒 giraffe|🦥 sloth|🦖 t_rex|🐉 dragon
🌵 cactus|🎄 christmas_tree|🌲 evergreen_tree|🌳 deciduous_tree|🌴 palm_tree|🌱 seedling|🌿 herb
🍀 four_leaf_clover|🍁 maple_leaf|🍂 fallen_leaf|🍄 mushroom|🌷 tulip|🌹 rose|🌻 sunflower
🌸 cherry_blossom|💐 bouquet|🌍 earth_africa|🌎 earth_americas|🌏 earth_asia|🌙 crescent_moon
⭐ star|🌟 star2|✨ sparkles|⚡ zap|🔥 fire|🌈 rainbow|☀️ sunny|⛅ partly_sunny|☁️ cloud
🌧️ rain|⛈️ thunderstorm|❄️ snowflake|⛄ snowman|🌊 ocean|💧 droplet|☔ umbrella
🍎 apple|🍌 banana|🍉 watermelon|🍇 grapes|🍓 strawberry|🍒 cherries|🍑 peach|🍍 pineapple|🥑 avocado
🍅 tomato|🥕 carrot|🌽 corn|🌶️ hot_pepper|🍞 bread|🧀 cheese|🍔 hamburger|🍟 fries|🍕 pizza
🌭 hotdog|🌮 taco|🍣 sushi|🍜 ramen|🍝 spaghetti|🍿 popcorn|🍩 doughnut|🍪 cookie|🎂 birthday
🍰 cake|🍫 chocolate_bar|🍬 candy|☕ coffee|🍵 tea|🍺 beer|🍻 beers|🥂 champagne_glass|🍷 wine_glass
🍸 cocktail
⚽ soccer|🏀 basketball|🏈 football|🎾 tennis|🎯 dart|🎮 video_game|🎲 game_die|🧩 jigsaw|🎨 art
🎬 clapper|🎤 microphone|🎧 headphones|🎵 musical_note|🎶 notes|🎸 guitar|🏆 trophy|🥇 first_place
🥈 second_place|🥉 third_place|🎉 tada|🎊 confetti_ball|🎈 balloon|🎁 gift
🚀 rocket|✈️ airplane|🚗 car|🚕 taxi|🚌 bus|🚲 bike|🚂 steam_locomotive|⛵ sailboat|🚢 ship
🛸 flying_saucer|🏠 house|🏢 office|🏭 factory|🏗️ building_construction|🗺️ world_map|🧭 compass
⛰️ mountain|🏖️ beach|🚧 construction|🚦 traffic_light|🛑 stop_sign|⚓ anchor
⌚ watch|📱 iphone|💻 computer laptop|⌨️ keyboard|🖥️ desktop_computer|🖨️ printer|🖱️ computer_mouse
💾 floppy_disk|💿 cd|📷 camera|📺 tv|🔋 battery|🔌 electric_plug|💡 bulb|🔦 flashlight|🕯️ candle
🗑️ wastebasket|💸 money_with_wings|💰 moneybag|💳 credit_card|💎 gem|⚖️ scales|🔧 wrench|🔨 hammer
🛠️ hammer_and_wrench|⚙️ gear|🧰 toolbox|🧲 magnet|🧪 test_tube|🧬 dna|🔬 microscope|🔭 telescope
📡 satellite|💊 pill|🩹 adhesive_bandage|🔑 key|🔒 lock|🔓 unlock|🔔 bell|🔕 no_bell|📣 mega
📢 loudspeaker|📦 package|📫 mailbox|📧 email|📨 incoming_envelope|✉️ envelope|📝 memo pencil
✏️ pencil2|🖊️ pen|📄 page_facing_up|📃 page_with_curl|📑 bookmark_tabs|📊 bar_chart
📈 chart_with_upwards_trend|📉 chart_with_downwards_trend|📅 date|📆 calendar|📌 pushpin
📍 round_pushpin|📎 paperclip|📏 straight_ruler|✂️ scissors|📁 file_folder|📂 open_file_folder
🗂️ card_index_dividers|📚 books|📖 book|🔖 bookmark|🏷️ label|🔍 mag|🔎 mag_right|⏰ alarm_clock
⏱️ stopwatch|⏳ hourglass_flowing|⌛ hourglass|🛡️ shield|⚔️ crossed_swords|🧹 broom|🧯 fire_extinguisher
✅ white_check_mark|☑️ ballot_box_with_check|✔️ heavy_check_mark|❌ x|❎ negative_squared_cross_mark
➕ plus|➖ minus|➗ divide|✖️ multiply|❓ question|❔ grey_question|❗ exclamation|‼️ bangbang
⚠️ warning|🚫 no_entry_sign|⛔ no_entry|♻️ recycle|🔁 repeat|🔄 arrows_counterclockwise
➡️ arrow_right|⬅️ arrow_left|⬆️ arrow_up|⬇️ arrow_down|↩️ leftwards_arrow_with_hook|🔗 link|🆕 new
🆗 ok|🆒 cool|🔴 red_circle|🟠 orange_circle|🟡 yellow_circle|🟢 green_circle|🔵 blue_circle
🟣 purple_circle|⚫ black_circle|⚪ white_circle|🏁 checkered_flag|🚩 triangular_flag|🏳️ white_flag
`

/** Every name with its emoji, in the order they are offered. */
export const EMOJI_NAMES: ReadonlyArray<readonly [name: string, emoji: string]> = ENTRIES.split(
	/[|\n]/u,
).flatMap((entry) => {
	const [emoji, ...names] = entry.trim().split(' ')
	return emoji ? names.map((name) => [name, emoji] as const) : []
})
