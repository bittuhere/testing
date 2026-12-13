// Rich, self-contained SVG cabinet art. Inline vectors keep every card crisp and
// available in offline builds, with no remote image/font dependency.
export default function GameArt({ art, className = '' }) {
  const common = {
    className: `game-art ${className}`.trim(),
    viewBox: '0 0 400 240',
    preserveAspectRatio: 'xMidYMid slice',
    role: 'img',
    'aria-hidden': 'true',
    focusable: 'false',
  }
  switch (art) {
    case 'flappy':
      return (
        <svg {...common}>
          <defs>
            <linearGradient id="flappy-sky" x2="0" y2="1"><stop stopColor="#142F59" /><stop offset=".58" stopColor="#2375A0" /><stop offset="1" stopColor="#FFB85C" /></linearGradient>
            <linearGradient id="flappy-pipe" x2="1" y2="0"><stop stopColor="#087A46" /><stop offset=".32" stopColor="#27E58B" /><stop offset=".68" stopColor="#11BC67" /><stop offset="1" stopColor="#075B3C" /></linearGradient>
            <linearGradient id="flappy-bird" x2="0" y2="1"><stop stopColor="#FFE889" /><stop offset="1" stopColor="#FF9F18" /></linearGradient>
            <filter id="flappy-glow"><feGaussianBlur stdDeviation="6" /></filter>
          </defs>
          <rect width="400" height="240" fill="url(#flappy-sky)" />
          <circle cx="330" cy="50" r="28" fill="#FFF2B2" opacity=".78" />
          <circle cx="330" cy="50" r="40" fill="#FFE27A" opacity=".18" filter="url(#flappy-glow)" />
          <g fill="#F4FAFF" opacity=".57">
            <path d="M42 62c0-12 10-21 22-21 8-17 34-17 42 0 16-2 26 7 26 20 0 10-8 16-21 16H64C50 77 42 72 42 62Z" />
            <path d="M222 96c0-8 7-15 15-15 6-12 24-12 30 0 11-2 19 5 19 15 0 8-6 12-15 12h-34c-9 0-15-4-15-12Z" opacity=".58" />
          </g>
          <path d="M0 154 74 119l64 34 88-48 77 49 97-48v75H0Z" fill="#2B705E" opacity=".6" />
          <path d="M0 177 82 143l86 31 70-42 77 44 85-24v58H0Z" fill="#164E50" opacity=".8" />
          <g stroke="#033D34" strokeWidth="4" fill="url(#flappy-pipe)">
            <path d="M267 -14h60v76h17v24h-94V62h17Z" />
            <path d="M267 153h60v101h-60Z" /><path d="M250 139h94v25h-94Z" />
          </g>
          <g fill="#B9FFD7" opacity=".36"><path d="M276 4h7v52h-7Z" /><path d="M276 170h7v69h-7Z" /></g>
          <path d="M0 203h400v37H0Z" fill="#7D572F" />
          <path d="M0 196h400v14H0Z" fill="#45C45D" />
          <path d="M0 208h400" stroke="#B4F26A" strokeWidth="4" strokeDasharray="3 17" opacity=".7" />
          <g transform="translate(124 113) rotate(-9)">
            <ellipse cx="-4" cy="45" rx="44" ry="9" fill="#082138" opacity=".34" />
            <path d="M-38 0c7-26 45-34 63-14 12 14 9 37-8 47-18 10-52 2-58-15Z" fill="url(#flappy-bird)" stroke="#A95C10" strokeWidth="4" />
            <path d="M-26 6c13-16 34-11 37 4 2 11-9 18-25 14-10-2-16-9-12-18Z" fill="#FF7D0A" stroke="#CF5C0A" strokeWidth="3" />
            <circle cx="14" cy="-10" r="12" fill="#FFF" /><circle cx="17" cy="-10" r="5.5" fill="#17213A" /><circle cx="19" cy="-12" r="1.8" fill="#FFF" />
            <path d="M28 1 57 8 29 16Z" fill="#FF6338" stroke="#B83D30" strokeWidth="3" strokeLinejoin="round" />
            <path d="M-43-4l-18-12m16 24-21 4" stroke="#FFE889" strokeWidth="4" strokeLinecap="round" opacity=".8" />
          </g>
          <g fill="#FFF4D3" opacity=".7"><circle cx="51" cy="127" r="3" /><circle cx="191" cy="46" r="2" /><circle cx="210" cy="142" r="2.5" /></g>
        </svg>
      )
    case 'pacman':
      return (
        <svg {...common}>
          <defs>
            <linearGradient id="pacman-bg" x2="0" y2="1"><stop stopColor="#121532" /><stop offset="1" stopColor="#050711" /></linearGradient>
            <filter id="pacman-neon"><feGaussianBlur stdDeviation="3.3" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
            <linearGradient id="pacman-gold" x2="0" y2="1"><stop stopColor="#FFF17A" /><stop offset="1" stopColor="#FFB800" /></linearGradient>
          </defs>
          <rect width="400" height="240" fill="url(#pacman-bg)" />
          <g fill="#7286FF" opacity=".65"><circle cx="34" cy="37" r="2" /><circle cx="366" cy="41" r="2" /><circle cx="340" cy="203" r="2" /><circle cx="59" cy="205" r="2" /></g>
          <g fill="none" stroke="#2C48FF" strokeWidth="8" strokeLinejoin="round" filter="url(#pacman-neon)">
            <path d="M30 30h340v180H30Z" />
            <path d="M30 82h94V30m58 0v52h94V30m94 52h-38v48h38M30 158h72v52m74 0v-52h70v52m124-52h-70v-45h-61" />
            <path d="M124 82v40h54m70 0H204v36m-102 0H64v-34m212-2h-28" />
          </g>
          <g fill="#FFE8A3" opacity=".92">
            <circle cx="52" cy="104" r="4" /><circle cx="80" cy="104" r="4" /><circle cx="108" cy="104" r="4" />
            <circle cx="246" cy="104" r="4" /><circle cx="274" cy="104" r="4" /><circle cx="302" cy="104" r="4" />
            <circle cx="198" cy="195" r="4" /><circle cx="227" cy="195" r="4" /><circle cx="256" cy="195" r="4" />
            <circle cx="52" cy="137" r="4" /><circle cx="347" cy="175" r="4" />
          </g>
          <circle cx="340" cy="102" r="10" fill="#FFF" opacity=".92" filter="url(#pacman-neon)" />
          <g transform="translate(123 131)">
            <circle cx="0" cy="0" r="43" fill="#FFDA35" opacity=".2" filter="url(#pacman-neon)" />
            <path d="M0 0 35-23A42 42 0 1 0 35 23Z" fill="url(#pacman-gold)" stroke="#FFF281" strokeWidth="3" />
            <circle cx="17" cy="-15" r="4" fill="#392B16" />
          </g>
          <g transform="translate(267 123)">
            <path d="M-31 12v-34c0-19 14-32 31-32s31 13 31 32v34l-9-8-10 9-12-9-10 9-11-9Z" fill="#FF4D83" stroke="#FF9ABD" strokeWidth="3" />
            <path d="M-22 10v-28c0-9 4-15 11-18v54l-11 9Z" fill="#FF8AB0" opacity=".55" />
            <ellipse cx="-11" cy="-7" rx="5" ry="8" fill="#FFF" /><ellipse cx="12" cy="-7" rx="5" ry="8" fill="#FFF" />
            <circle cx="-9" cy="-5" r="2.6" fill="#172241" /><circle cx="14" cy="-5" r="2.6" fill="#172241" />
          </g>
          <path d="M22 221h356" stroke="#3E5EFF" strokeWidth="2" opacity=".45" />
        </svg>
      )
    case 'snake':
      return (
        <svg {...common}>
          <defs>
            <linearGradient id="snake-bg" x2="0" y2="1"><stop stopColor="#09251E" /><stop offset="1" stopColor="#07120F" /></linearGradient>
            <pattern id="snake-grid" width="28" height="28" patternUnits="userSpaceOnUse"><path d="M28 0H0v28" fill="none" stroke="#2B6A4F" strokeWidth="1" opacity=".38" /></pattern>
            <linearGradient id="snake-body" x2="0" y2="1"><stop stopColor="#63FFD3" /><stop offset="1" stopColor="#00B77F" /></linearGradient>
            <filter id="snake-glow"><feGaussianBlur stdDeviation="6" /></filter>
          </defs>
          <rect width="400" height="240" fill="url(#snake-bg)" />
          <rect width="400" height="240" fill="url(#snake-grid)" />
          <circle cx="213" cy="117" r="92" fill="#00E0A4" opacity=".08" filter="url(#snake-glow)" />
          <path d="M53 181h91v-58h79V68h100" fill="none" stroke="#004E3D" strokeWidth="46" strokeLinejoin="round" strokeLinecap="round" />
          <path d="M53 177h91v-58h79V68h100" fill="none" stroke="url(#snake-body)" strokeWidth="34" strokeLinejoin="round" strokeLinecap="round" />
          <path d="M59 177h80m12-58h63m16-43h75" stroke="#B5FFE8" strokeWidth="3" strokeDasharray="3 21" strokeLinecap="round" opacity=".8" />
          <g transform="translate(323 68)">
            <circle r="23" fill="#00E0A4" opacity=".18" filter="url(#snake-glow)" />
            <rect x="-18" y="-15" width="40" height="34" rx="13" fill="#3AF3A9" stroke="#B5FFE8" strokeWidth="3" />
            <circle cx="-7" cy="-4" r="3.2" fill="#07120F" /><circle cx="8" cy="-4" r="3.2" fill="#07120F" />
            <path d="M-4 8q5 5 10 0" fill="none" stroke="#063B2C" strokeWidth="2.2" strokeLinecap="round" />
          </g>
          <g transform="translate(320 174)">
            <path d="M-2-16c-5-12 8-17 14-13-1 8-7 13-14 13Z" fill="#A9FF5F" />
            <path d="M0-10c-2-8 0-13 4-17" stroke="#4DAD42" strokeWidth="3" fill="none" />
            <path d="M0-11c-12-14-31-5-29 13 2 18 15 25 31 34 16-9 29-17 31-34 2-18-17-27-33-13Z" fill="#FF4F5E" stroke="#FF9B8D" strokeWidth="3" />
            <path d="M-20 3c2-10 12-17 21-11" fill="none" stroke="#FFB1A3" strokeWidth="4" strokeLinecap="round" opacity=".8" />
          </g>
          <g fill="#70FFD4" opacity=".65"><circle cx="52" cy="48" r="2" /><circle cx="357" cy="37" r="2" /><circle cx="56" cy="218" r="2" /><circle cx="271" cy="214" r="2" /></g>
          <path d="M22 22h356v196H22Z" fill="none" stroke="#00E0A4" strokeWidth="2" opacity=".18" />
        </svg>
      )
    case 'dino':
      return (
        <svg {...common}>
          <defs>
            <linearGradient id="dino-sky" x2="0" y2="1"><stop stopColor="#BDEBFA" /><stop offset=".65" stopColor="#F7F2D5" /><stop offset="1" stopColor="#E7C787" /></linearGradient>
            <linearGradient id="dino-dune" x2="0" y2="1"><stop stopColor="#E1B66D" /><stop offset="1" stopColor="#A96943" /></linearGradient>
            <filter id="dino-shadow"><feGaussianBlur stdDeviation="5" /></filter>
          </defs>
          <rect width="400" height="240" fill="url(#dino-sky)" />
          <circle cx="320" cy="52" r="27" fill="#FFD558" />
          <circle cx="320" cy="52" r="42" fill="#FFD558" opacity=".24" filter="url(#dino-shadow)" />
          <g fill="#FFF" opacity=".58"><path d="M52 56c0-9 8-16 18-16 6-13 26-13 32 0 12-1 20 6 20 15s-7 13-17 13H69c-10 0-17-4-17-12Z" /><path d="M198 83c0-7 6-12 13-12 5-10 20-10 25 0 9-1 15 4 15 12s-5 10-13 10h-27c-8 0-13-3-13-10Z" /></g>
          <path d="M0 151 77 103l42 39 57-62 80 78 67-54 77 45v91H0Z" fill="#A0B49A" opacity=".55" />
          <path d="M0 173q69-45 141-4 68-47 133-5 69-33 126 3v73H0Z" fill="url(#dino-dune)" />
          <ellipse cx="129" cy="199" rx="77" ry="12" fill="#433D36" opacity=".24" filter="url(#dino-shadow)" />
          <path d="M0 198h400v42H0Z" fill="#555954" />
          <path d="M0 197h400" stroke="#70756D" strokeWidth="5" />
          <g stroke="#B9B9A8" strokeWidth="3" opacity=".7"><path d="M24 218h34m47 0h20m63 0h42m61 0h21m48 0h33" /></g>
          <g transform="translate(105 130)" fill="#454C4C">
            <path d="M-47 21h19v-26h14v-20h35v13h19v30h19v16h-22v22h-14V43H3v18h-15V43h-20v18h-15v-22h-18Z" />
            <path d="M-6-25 7-36l12 11" fill="#454C4C" />
            <circle cx="22" cy="-12" r="3" fill="#F8F5E8" />
            <path d="M-48 20-61 10l-7 4 16 13" fill="none" stroke="#454C4C" strokeWidth="8" strokeLinecap="round" />
          </g>
          <g transform="translate(293 149)" stroke="#496D4B" strokeWidth="10" strokeLinecap="square" fill="none">
            <path d="M0 48V-12m0 11h-19v-20m19 2h19v-24" />
          </g>
          <g fill="#546E52"><path d="M286 113v-31h11v31Zm-18-5V90h14v18Zm26-28V62h13v18Z" /></g>
          <path d="M170 114q16-20 32 0m24 3q16-20 32 0" fill="none" stroke="#727F7B" strokeWidth="3" strokeLinecap="round" opacity=".7" />
        </svg>
      )
    case 'tictactoe':
      return (
        <svg {...common}>
          <defs>
            <linearGradient id="ttt-bg" x2="0" y2="1"><stop stopColor="#142740" /><stop offset="1" stopColor="#080F1D" /></linearGradient>
            <linearGradient id="ttt-board" x2="0" y2="1"><stop stopColor="#1F3651" /><stop offset="1" stopColor="#111D31" /></linearGradient>
            <filter id="ttt-glow"><feGaussianBlur stdDeviation="4" /></filter>
          </defs>
          <rect width="400" height="240" fill="url(#ttt-bg)" />
          <circle cx="73" cy="72" r="51" fill="#3BD6FF" opacity=".09" filter="url(#ttt-glow)" />
          <circle cx="328" cy="177" r="62" fill="#FF4D8D" opacity=".1" filter="url(#ttt-glow)" />
          <g fill="#263B55" opacity=".5"><circle cx="34" cy="39" r="2" /><circle cx="367" cy="49" r="2" /><circle cx="348" cy="210" r="2" /><circle cx="50" cy="204" r="2" /></g>
          <rect x="106" y="24" width="188" height="190" rx="22" fill="#050A12" opacity=".48" />
          <rect x="100" y="18" width="188" height="190" rx="22" fill="url(#ttt-board)" stroke="#354965" strokeWidth="2" />
          <g stroke="#42617D" strokeWidth="5" strokeLinecap="round"><path d="M162 42v142m64-142v142M122 81h144M122 145h144" /></g>
          <g stroke="#FFCB47" strokeWidth="10" strokeLinecap="round" filter="url(#ttt-glow)" opacity=".5"><path d="M128 45 151 68m0-23-23 23" /><path d="M238 45 261 68m0-23-23 23" /></g>
          <g stroke="#FFD65A" strokeWidth="8" strokeLinecap="round"><path d="M128 45 151 68m0-23-23 23" /><path d="M238 45 261 68m0-23-23 23" /><path d="M128 111 151 134m0-23-23 23" /></g>
          <g fill="none" stroke="#FF4D8D" strokeWidth="8" filter="url(#ttt-glow)" opacity=".55"><circle cx="194" cy="56" r="17" /><circle cx="250" cy="168" r="17" /></g>
          <g fill="none" stroke="#FF69A4" strokeWidth="7"><circle cx="194" cy="56" r="16" /><circle cx="250" cy="168" r="16" /></g>
          <path d="M122 152 266 75" stroke="#3BD6FF" strokeWidth="3" strokeDasharray="6 8" opacity=".65" />
          <circle cx="195" cy="113" r="5" fill="#FFE8A3" />
        </svg>
      )
    case 'rpsonline':
      return (
        <svg {...common}>
          <defs>
            <linearGradient id="rpsonline-bg" x2="1" y2="1"><stop stopColor="#30152E" /><stop offset=".52" stopColor="#161829" /><stop offset="1" stopColor="#10213A" /></linearGradient>
            <linearGradient id="rpsonline-pink" x2="0" y2="1"><stop stopColor="#FF9FC1" /><stop offset="1" stopColor="#FF3E82" /></linearGradient>
            <linearGradient id="rpsonline-cyan" x2="0" y2="1"><stop stopColor="#9DF4FF" /><stop offset="1" stopColor="#3BD6FF" /></linearGradient>
            <filter id="rpsonline-glow"><feGaussianBlur stdDeviation="5" /></filter>
          </defs>
          <rect width="400" height="240" fill="url(#rpsonline-bg)" />
          <path d="M0 178q90-36 200 0 106-37 200 0v62H0Z" fill="#0A0E18" opacity=".65" />
          <g opacity=".22" fill="#FF4D8D"><circle cx="86" cy="110" r="57" filter="url(#rpsonline-glow)" /></g>
          <g opacity=".23" fill="#3BD6FF"><circle cx="315" cy="111" r="57" filter="url(#rpsonline-glow)" /></g>
          <circle cx="76" cy="110" r="43" fill="#301426" stroke="#FF4D8D" strokeWidth="3" />
          <circle cx="324" cy="110" r="43" fill="#12293B" stroke="#3BD6FF" strokeWidth="3" />
          <text x="76" y="115" fill="#FFD4E2" textAnchor="middle" fontSize="12" fontWeight="900" letterSpacing="2">PLAYER 1</text>
          <text x="324" y="115" fill="#BCEFFF" textAnchor="middle" fontSize="12" fontWeight="900" letterSpacing="2">PLAYER 2</text>
          <g transform="translate(152 93) rotate(-12)">
            <path d="M0 10 12-18l12-5 9 10-5 12 8 10-11 18-20-3-9-9Z" fill="#B9C9D8" stroke="#F0F5FF" strokeWidth="3" strokeLinejoin="round" />
            <path d="M4 7 16 3l12 4" fill="none" stroke="#8594A9" strokeWidth="3" />
          </g>
          <path d="M198 87 208 101l-10 14m10-14 10-14m-10 14 10 14" fill="none" stroke="#FFE06A" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
          <g transform="translate(248 93) rotate(12)" fill="url(#rpsonline-cyan)" stroke="#D6FBFF" strokeWidth="3" strokeLinejoin="round">
            <path d="M-12-22h26v49h-26Z" /><path d="M-6-11h15M-6-2h15M-6 7h15" stroke="#2281A0" strokeWidth="2" />
          </g>
          <path d="M21 198h358" stroke="#FF4D8D" strokeWidth="2" opacity=".34" />
          <g fill="#FFF" opacity=".62"><circle cx="40" cy="38" r="2" /><circle cx="356" cy="46" r="2" /><circle cx="197" cy="39" r="1.7" /><circle cx="30" cy="151" r="1.6" /></g>
        </svg>
      )
    case 'rps':
      return (
        <svg {...common}>
          <defs>
            <linearGradient id="rps-bg" x2="0" y2="1"><stop stopColor="#25183B" /><stop offset="1" stopColor="#111222" /></linearGradient>
            <radialGradient id="rps-orb"><stop stopColor="#714DE0" stopOpacity=".6" /><stop offset="1" stopColor="#34205B" stopOpacity="0" /></radialGradient>
            <linearGradient id="rps-paper" x2="0" y2="1"><stop stopColor="#FFF" /><stop offset="1" stopColor="#C9D2E5" /></linearGradient>
            <filter id="rps-glow"><feGaussianBlur stdDeviation="5" /></filter>
          </defs>
          <rect width="400" height="240" fill="url(#rps-bg)" />
          <ellipse cx="200" cy="125" rx="153" ry="99" fill="url(#rps-orb)" />
          <circle cx="200" cy="120" r="80" fill="#211934" stroke="#B388FF" strokeWidth="3" strokeDasharray="12 10" opacity=".88" />
          <circle cx="200" cy="120" r="62" fill="#171527" stroke="#573A8E" strokeWidth="2" />
          <circle cx="200" cy="120" r="35" fill="#0E101C" stroke="#7654C9" strokeWidth="3" />
          <g filter="url(#rps-glow)" opacity=".5"><circle cx="200" cy="120" r="24" fill="#B388FF" /></g>
          <rect x="179" y="101" width="42" height="38" rx="8" fill="#151423" stroke="#D0AEFF" strokeWidth="3" />
          <path d="M188 114h8m8 0h8m-24 10h8m8 0h8" stroke="#D0AEFF" strokeWidth="3" strokeLinecap="round" />
          <g transform="translate(99 114) rotate(-17)">
            <path d="M-29 19q-10-13 0-27l17-16q7-6 13 1l7 9 13-1q9 0 11 9l3 17q1 9-10 13l-27 8q-18 5-27-13Z" fill="#9DA7BD" stroke="#E5EBFA" strokeWidth="3" />
            <path d="m-8-7 25 2m-22 13 28-1" stroke="#6C7690" strokeWidth="3" strokeLinecap="round" />
          </g>
          <g transform="translate(200 44) rotate(3)">
            <path d="M-20-26h40v58h-40Z" fill="url(#rps-paper)" stroke="#FFF" strokeWidth="3" />
            <path d="M-11-12h22m-22 11h22m-22 11h18" stroke="#8A94A8" strokeWidth="3" strokeLinecap="round" />
            <path d="M10-26v12h12" fill="#E5EAF2" />
          </g>
          <g transform="translate(300 115) rotate(16)" fill="none" stroke="#FF5A9A" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M-21-22 3 4m-3-26-23 26" />
            <circle cx="-25" cy="17" r="12" stroke="#67DFFF" /><circle cx="7" cy="17" r="12" stroke="#67DFFF" />
          </g>
          <text x="200" y="207" fill="#E2D4FF" textAnchor="middle" fontSize="12" fontWeight="900" letterSpacing="3">CHOOSE YOUR MOVE</text>
          <g fill="#DCCBFF" opacity=".62"><circle cx="49" cy="47" r="2" /><circle cx="354" cy="52" r="2" /><circle cx="345" cy="197" r="1.7" /><circle cx="54" cy="193" r="1.7" /></g>
        </svg>
      )
    case 'minecraft':
      return (
        <svg {...common}>
          <defs>
            <linearGradient id="mc-sky" x2="0" y2="1"><stop stopColor="#4AA9D1" /><stop offset=".56" stopColor="#A7D9CE" /><stop offset="1" stopColor="#DFF0B4" /></linearGradient>
            <linearGradient id="mc-grass" x2="0" y2="1"><stop stopColor="#8CF45C" /><stop offset=".24" stopColor="#4EA641" /><stop offset="1" stopColor="#355931" /></linearGradient>
            <filter id="mc-shadow"><feGaussianBlur stdDeviation="8" /></filter>
          </defs>
          <rect width="400" height="240" fill="url(#mc-sky)" />
          <circle cx="324" cy="48" r="24" fill="#FFF2A1" />
          <g fill="#F5FFFF" opacity=".78">
            <path d="M42 56V45h12V33h12V26h31v9h12v13h13v15H42Z" />
            <path d="M236 69V58h10V45h13V37h28v10h12v12h10v14h-73Z" opacity=".7" />
          </g>
          <path d="M0 160 63 97l60 63 64-89 80 88 51-54 82 55v80H0Z" fill="#5F8F7A" />
          <path d="M0 176 93 126l67 50 67-67 70 66 50-35 53 28v72H0Z" fill="#436C50" />
          <path d="M0 186h400v54H0Z" fill="#32633D" />
          <g>
            <path d="M0 178h400v24H0Z" fill="url(#mc-grass)" />
            <path d="M16 202h94v38H16Z" fill="#735133" /><path d="M110 202h94v38h-94Z" fill="#60432F" />
            <path d="M204 202h94v38h-94Z" fill="#735133" /><path d="M298 202h102v38H298Z" fill="#60432F" />
            <path d="M16 202v38m94-38v38m94-38v38m94-38v38" stroke="#3F342C" strokeWidth="3" opacity=".55" />
            <path d="M0 185h400" stroke="#C1FF7B" strokeWidth="4" opacity=".45" />
          </g>
          <g transform="translate(192 117)">
            <ellipse cx="0" cy="58" rx="34" ry="8" fill="#20372A" opacity=".32" filter="url(#mc-shadow)" />
            <path d="M-25-19h50v48h-50Z" fill="#46AF42" stroke="#287A38" strokeWidth="4" />
            <path d="M-25-19h25v48h-25Z" fill="#6BD84A" opacity=".38" />
            <path d="M-15-7h9v9h-9Zm21 0h9v9H6Zm-10 14h18v17H-4Z" fill="#12231D" />
            <path d="M-19 29h38v30h-38Z" fill="#31893B" stroke="#22652F" strokeWidth="3" />
            <path d="M-12 34h7v19h-7Zm17 0h7v19H5Z" fill="#4FC248" />
          </g>
          <g fill="#8EF66C"><path d="M66 177v-25h8v25Zm-9-17h25v7H57Z" /><path d="M330 177v-24h8v24Zm-9-16h25v7h-25Z" /></g>
          <g fill="#97B6D5" opacity=".6"><path d="m46 220 7-12 7 12Z" /><path d="m351 225 6-10 7 10Z" /></g>
        </svg>
      )
    default:
      return (
        <svg {...common}>
          <defs><linearGradient id="default-art-bg" x2="0" y2="1"><stop stopColor="#26314C" /><stop offset="1" stopColor="#11131F" /></linearGradient></defs>
          <rect width="400" height="240" fill="url(#default-art-bg)" />
          <circle cx="200" cy="120" r="58" fill="#FFB400" />
          <path d="M110 200h180" stroke="#FFB400" strokeWidth="4" opacity=".4" />
        </svg>
      )
  }
}
