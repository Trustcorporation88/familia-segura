-- Atalho do iPhone: aceita números com vírgula ("-22,3245").
--
-- Com o iPhone em português, o Atalhos escreve latitude/longitude com vírgula.
-- Em campos "Número" a conversão falha e chega 0; por isso o atalho passa a
-- mandar os valores como Texto e o servidor converte (vírgula ou ponto).
-- Se a posição for inválida, o erro agora mostra o que foi recebido.

-- A versão numérica vira interna (sem acesso público).
do $$
begin
  if to_regprocedure('public.report_location_num(text,double precision,double precision,double precision,double precision)') is null
     and to_regprocedure('public.report_location(text,double precision,double precision,double precision,double precision)') is not null then
    alter function public.report_location(text, double precision, double precision, double precision, double precision)
      rename to report_location_num;
  end if;
end $$;
revoke all on function public.report_location_num(text, double precision, double precision, double precision, double precision)
  from public, anon, authenticated;

-- "-22,3245" / "-22.3245" / " 57 % " -> número; qualquer outra coisa -> null.
create or replace function public.parse_decimal(p text)
returns double precision
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := replace(regexp_replace(coalesce(p, ''), '[^0-9,.\-]', '', 'g'), ',', '.');
begin
  if v !~ '^-?[0-9]+(\.[0-9]+)?$' then return null; end if;
  return v::double precision;
end;
$$;

-- Mesma URL de antes (rpc/report_location); agora recebe texto ou número.
create or replace function public.report_location(
  p_token text,
  p_lat text,
  p_lng text,
  p_battery text default null,
  p_accuracy text default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_lat double precision := public.parse_decimal(p_lat);
  v_lng double precision := public.parse_decimal(p_lng);
begin
  if v_lat is null or v_lng is null or (v_lat = 0 and v_lng = 0) then
    raise exception 'invalid_position' using errcode = '22023',
      detail = format('Recebido p_lat=%s p_lng=%s. Use campos do tipo Texto com Latitude e Longitude da Localização Atual.',
                      coalesce(p_lat, '(vazio)'), coalesce(p_lng, '(vazio)'));
  end if;
  return public.report_location_num(p_token, v_lat, v_lng, public.parse_decimal(p_battery), public.parse_decimal(p_accuracy));
end;
$$;

revoke all on function public.report_location(text, text, text, text, text) from public;
grant execute on function public.report_location(text, text, text, text, text) to anon, authenticated;
