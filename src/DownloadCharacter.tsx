import { memo, useEffect, useRef, type CSSProperties } from 'react';
import {
  carriers,
  strideDuration,
  type Carrier,
  type Delivery,
} from './delivery';
import './download-character.css';

function Parcel({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <path fill="#271930" d="M0 0h7v6H0z" />
      <path fill="#e88832" d="M1 1h5v4H1z" />
      <path fill="#ffcf68" d="M1 1h5v2H1zM1 3h3v1H1z" />
      <path fill="#fff3b0" d="M3 1h1v3H3z" />
    </g>
  );
}

function Turtle() {
  return (
    <>
      <g className="feet">
        <path fill="#163849" d="M4 11h4v4H4zm9 0h4v4h-4z" />
        <path fill="#72dc87" d="M5 12h2v2H5zm9 0h2v2h-2z" />
      </g>
      <g className="feet back">
        <path fill="#38aa80" d="M8 12h2v2H8zm8-1h2v3h-2z" />
      </g>
      <path
        fill="#122934"
        d="M0 9h4V7h2V5h9v1h2v2h1V5h5v1h1v5h-3v1h-4v1H4v-1H2v-1H0z"
      />
      <path fill="#a2eb78" d="M2 10h3v1H2zm15 0h2V6h4v4h-3v1h-3z" />
      <path fill="#f5ed96" d="M5 11h12v1H5zm15-2h3v1h-3z" />
      <path fill="#28a080" d="M5 8h2V6h8v1h1v2h1v2H4v-1h1z" />
      <path fill="#6ad775" d="M6 8h2V7h2v2H6zm5-1h3v2h-3zm-3 3h5v1H8z" />
      <path fill="#141728" d="M21 7h1v2h-1z" />
      <Parcel x={7} y={0} />
    </>
  );
}

function Horse() {
  return (
    <>
      <g className="feet back">
        <path
          fill="#a35942"
          d="M7 9h2v3H8v2h1v2H6v-4H5v-2zm8 0h2v2h2v4h-2v-3h-2z"
        />
      </g>
      <g className="feet">
        <path
          fill="#ffbb77"
          d="M6 10h3v2H7v1H6v2H3v-1h1v-2h2zm7 0h3v2h1v2h2v1h-3v-1h-1v-2h-2z"
        />
        <path fill="#341d32" d="M2 14h3v2H2zm15 0h3v2h-3z" />
      </g>
      <g className="tail">
        <path fill="#56283c" d="M7 7H3v1H1v3H0v2h3v-1h1V9h3z" />
        <path fill="#f7864b" d="M2 9h1v2H2zM3 8h2v1H3z" />
      </g>
      <path
        fill="#28162a"
        d="M4 7h2V6h7V4h2V2h2V0h1v1h2V0h1v3h1v1h2v4h-4V7h-2v3h-2v2H6v-1H4z"
      />
      <path
        fill="#bf6242"
        d="M5 8h2V7h8V5h2V3h4v2h2v2h-3V6h-3v3h-2v2H6v-1H5z"
      />
      <path fill="#ffb771" d="M6 7h9v1H6zm8 1h2v2h-2zm4-5h3v1h-3z" />
      <path fill="#ffe6ca" d="M20 4h1v1h1v1h1v1h-2V6h-1zM8 10h5v1H8z" />
      <path fill="#3b1a30" d="M18 4h1v1h-1zM14 4h1V3h2v1h-1v2h-2z" />
      <path fill="#9a70fa" d="M8 7h5v2H8z" />
      <Parcel x={7} y={1} />
    </>
  );
}

function Wheels({ rear, front }: { rear: number; front: number }) {
  return (
    <>
      {[rear, front].map((x) => (
        <g key={x} transform={`translate(${x} 10)`}>
          <path fill="#151526" d="M-2 -3h4v1h1v4H2v1h-4V2h-1v-4h1z" />
          <path fill="#aea6cc" d="M-1 -2h2v1h1v2H1v1h-2V1h-1v-2h1z" />
          <path className="spoke" fill="#493c60" d="M-2 0h1v-1h3v1H1v1h-3z" />
        </g>
      ))}
    </>
  );
}

function Car({ race }: { race: boolean }) {
  return (
    <>
      <path
        className="exhaust"
        fill={race ? '#ff9c64' : '#c4d1ff'}
        d="M1 9h3v1H1zm-3 2h2v1h-2z"
      />
      <g className="suspension">
        {race ? (
          <>
            <path
              fill="#2a1728"
              d="M0 4h6v2H4v2h4V6h3V4h3v1h1v2h4v1h3v1h2v3H1V8h1V6H0z"
            />
            <path
              fill="#ff475f"
              d="M0 4h6v1H0zm3 2h1v2H3zm1 2h5V7h5v1h4v1h3v2H4zM21 10h3v1h-3z"
            />
            <path
              fill="#ffdfc2"
              d="M10 8h2v1h-2zm-1 1h2v1H9zm3-4h2v2h-2zM20 9h2v1h-2z"
            />
            <path fill="#8df1ff" d="M13 5h2v1h-2z" />
            <Parcel x={5} y={2} />
          </>
        ) : (
          <>
            <path
              fill="#10233f"
              d="M1 6h4V4h2V3h9v1h2v2h3v1h2v2h1v3H1v-1H0V8h1z"
            />
            <path fill="#3597df" d="M2 7h4V5h2V4h8v1h1v2h4v1h1v3H2z" />
            <path fill="#6de9ed" d="M3 7h17v1H3zM9 4h6v1H9zm0 5h6v1H9z" />
            <path fill="#1a3055" d="M7 6h1V5h3v2H7zm5-1h3v1h1v1h-4z" />
            <path fill="#fffaba" d="M20 8h2v1h-2z" />
            <path fill="#ff896b" d="M1 7h2v2H1z" />
            <Parcel x={2} y={1} />
          </>
        )}
      </g>
      <Wheels rear={5} front={18} />
    </>
  );
}

function Jet() {
  return (
    <>
      <g className="engine">
        <path fill="#6387ff" d="M-2 7h9v3h-9z" />
        <path fill="#83faff" d="M0 8h7v1H0z" />
      </g>
      <path
        fill="#17132f"
        d="M1 2h4v1h1v1h1v1h3L7 0h5v1h1v2h2v2h4v1h2v1h2v1h1v2h-8v2h-2v2h-2v2H7l3-6H4V9H2V6z"
      />
      <path
        fill="#a0b3ef"
        d="M3 3h2v2h2v1h6l-4-5h2l5 5h3v1h2v1h2v1h-7l-6 6H9l3-6H5V8H4V6z"
      />
      <path fill="#ecf9ff" d="M6 6h11v1H6zm-1 1h10v1H5zm9 2h2l-6 5z" />
      <path
        fill="#6763cf"
        d="M3 3h2v2H3zm4 5h5v1H7zM10 1h2v1h-2zM9 14h2v1H9z"
      />
      <path fill="#24dbff" d="M16 6h3v1h1v1h-3V7h-1z" />
      <path fill="#ffbe4c" d="M8 6h3v2H8z" />
    </>
  );
}

function Rocket() {
  return (
    <>
      <path
        fill="#140d29"
        d="M6 0h6v1h2v2h2v1h3v1h2v1h2v1h1v2h-1v1h-2v1h-2v1h-3v1h-2v2h-2v1H6v-3h1v-2H5V5h2V3H6z"
      />
      <path
        fill="#b88bff"
        d="M7 1h4v1h2v2h2v2H9V4H8V3H7zM7 15h4v-1h2v-2h2v-2H9v2H8v1H7z"
      />
      <path fill="#f7efff" d="M9 5h9v1h2v1h2v2h-2v1h-2v1H9z" />
      <path fill="#bbb3ee" d="M9 9h10v1h-1v1H9z" />
      <path fill="#462385" d="M14 6h4v3h-4zM7 6h2v4H7z" />
      <path fill="#58e8ff" d="M15 6h2v2h-2z" />
      <g className="engine">
        <path fill="#ff8865" d="M1 7h3V6h3v4H4V9H1z" />
        <path fill="#fff8bb" d="M3 7h4v2H3z" />
      </g>
      <path
        className="exhaust"
        fill="#ffce78"
        d="M-3 5h2v1h-2zm2 5h2v1h-2zM-6 8h2v1h-2z"
      />
      <path fill="#dc7733" d="M10 6h3v3h-3z" />
      <path fill="#ffce78" d="M10 6h3v2h-3z" />
    </>
  );
}

function Saucer() {
  return (
    <>
      <g className="warp">
        <path fill="#93f7fe" d="M-3 4h5v1h-5zM-6 9h7v1h-7zm4 3h6v1h-6z" />
        <path fill="#dec0ff" d="M0 0h1v3H0zM-1 1h3v1h-3zm-6 5h1v1h-1z" />
      </g>
      <path
        fill="#1f1536"
        d="M0 8h2V6h3V5h2V3h1V2h2V1h5v1h2v2h1v2h3v1h2v1h1v3h-2v1h-3v1H5v-1H2v-1H0z"
      />
      <path fill="#42d5df" d="M7 7h1V4h1V3h2V2h4v1h1v1h1v3z" />
      <path fill="#b2faff" d="M9 5h1V4h2v1h-1v1H9z" />
      <path fill="#985bea" d="M2 8h2V7h16v1h2v1h1v1h-3v1H4v-1H1V9h1z" />
      <path fill="#eac3ff" d="M5 7h14v1H5zM2 8h4v1H2zm16 0h4v1h-4z" />
      <path
        className="lights"
        fill="#69ffff"
        d="M3 9h2v1H3zm5 0h2v1H8zm6 0h2v1h-2zm5 0h2v1h-2z"
      />
      <path fill="#73f9fa" opacity=".65" d="M10 11h4l4 5H6z" />
      <g transform="translate(9 11) scale(.85)">
        <Parcel x={0} y={0} />
      </g>
    </>
  );
}

function Sprite({ name }: { name: Carrier }) {
  switch (name) {
    case 'parcel':
      return (
        <g>
          <path fill="#2a1832" d="M6 1h12v1h1v2h1v10H4V4h1V2h1z" />
          <path fill="#ee963c" d="M5 5h14v8H5z" />
          <path fill="#c0692c" d="M16 5h3v8h-3zM5 12h11v1H5z" />
          <path fill="#ffcd68" d="M6 3h1V2h10v1h1v2H6zM5 5h14v1H5z" />
          <path fill="#fff3b0" d="M10 2h3v2h1v4h-3V4h-1z" />
          <path fill="#fff3ce" d="M6 9h4v2H6z" />
          <path fill="#904630" d="M16 10h2v1h-2z" />
        </g>
      );
    case 'turtle':
      return <Turtle />;
    case 'horse':
      return <Horse />;
    case 'car':
    case 'racer':
      return <Car race={name === 'racer'} />;
    case 'jet':
      return <Jet />;
    case 'rocket':
      return <Rocket />;
    case 'ufo':
      return <Saucer />;
  }
}

const Artwork = memo(function Artwork({ name }: { name: Carrier }) {
  return (
    <svg
      className="carrier-art"
      viewBox="0 0 24 16"
      width="36"
      height="24"
      shapeRendering="crispEdges"
      focusable="false"
    >
      <Sprite name={name} />
    </svg>
  );
});

type Props = {
  delivery?: Delivery;
  lastByteAt?: number;
  rate: number;
  ratio: number;
};

export function DownloadCharacter({
  delivery,
  lastByteAt,
  rate,
  ratio,
}: Props) {
  const position = useRef<HTMLSpanElement>(null);
  const initial = useRef(lastByteAt);
  useEffect(() => {
    const node = position.current;
    if (!node || lastByteAt === undefined || lastByteAt === initial.current)
      return;
    // A new packet renews the deadline without rendering the sprite again.
    // The first snapshot alone never starts an animation.
    node.classList.add('is-moving');
    const timer = window.setTimeout(
      () => node.classList.remove('is-moving'),
      1200,
    );
    return () => window.clearTimeout(timer);
  }, [lastByteAt]);
  const level = delivery?.level ?? 0;
  const name = carriers[level].name;
  return (
    <span className="carrier-window" aria-hidden="true">
      <span
        className="carrier-position"
        ref={position}
        style={{
          transform: `translateX(clamp(18px, ${ratio * 100}%, 100% - 18px))`,
        }}
      >
        <span
          key={name}
          className="carrier"
          data-carrier={name}
          data-change={delivery?.change}
          style={
            { '--stride': strideDuration(level, rate) + 'ms' } as CSSProperties
          }
        >
          <Artwork name={name} />
        </span>
      </span>
    </span>
  );
}
