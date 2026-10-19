function draw_curve_on_skull(stl_path)
%DRAW_CURVE_ON_SKULL  Load a skull STL, draw a curve on it, plot and save the curve.
%
%   draw_curve_on_skull()            -> file dialog (starts in ../data)
%   draw_curve_on_skull('skull.stl') -> load that STL directly
%
%   Simplified tool: no robot design.  The user clicks points on the skull
%   (first point = burr hole), a smooth curve is fitted through them and
%   projected onto the bone surface, the curve is plotted on its own, and
%   everything is saved to ../results/curve_<date>_<time>/ :
%       fig_curve_on_skull.png / .fig   curve drawn on the skull
%       fig_curve_only.png / .fig       the curve alone (3-D)
%       curve_3d.csv                    arc length s and X, Y, Z of the curve
%       clicked_points.csv              the clicked points
%       curve.mat                       all of the above as a struct

close all; clc;
root = fileparts(fileparts(mfilename('fullpath')));
fprintf('=== Draw curve on skull ===\n');

%% ---- load STL ----------------------------------------------------------
if nargin < 1 || isempty(stl_path)
    [fn, fp] = uigetfile({'*.stl', 'STL files'}, 'Select skull STL', fullfile(root, 'data'));
    if isequal(fn, 0), error('No STL selected.'); end
    stl_path = fullfile(fp, fn);
end
fprintf('Loading %s ...\n', stl_path);
TR = stlread(stl_path);
V = TR.Points; F = TR.ConnectivityList;
fprintf('Loaded: %d vertices, %d faces\n', size(V,1), size(F,1));

%% ---- figure ------------------------------------------------------------
fig = figure('Name', 'Draw curve on skull', 'NumberTitle', 'off', 'Color', 'w', ...
    'Position', [40 40 1350 850]);
ax = axes('Position', [0.01 0.07 0.76 0.90]);
patch('Faces', F, 'Vertices', V, 'FaceColor', [.92 .85 .75], 'EdgeColor', 'none', ...
    'FaceAlpha', 0.9, 'FaceLighting', 'gouraud', 'AmbientStrength', 0.4);
hold on; axis equal; grid on;
xlabel('X (mm)'); ylabel('Y (mm)'); zlabel('Z (mm)');
camlight('headlight'); camlight('right'); material dull;
ht = title('Rotate the skull, then click "Start Drawing".', 'FontSize', 12);
rotate3d(ax, 'on');

pts = [];

%% ---- buttons -----------------------------------------------------------
px = 0.79; pw = 0.20; bh = 0.045; gap = 0.008; y = 0.95;
lbl(fig, px, y, pw, 'First point = burr hole', 10, [.5 0 .5]);
y = y - bh - gap; mkbtn(fig, px, y, pw, bh, 'Start Drawing', [.70 .92 .70], @cb_draw);
bw2 = (pw - gap)/2;
y = y - bh - gap;
mkbtn(fig, px, y, bw2, bh, 'Move point', [.85 .85 .95], @cb_move);
mkbtn(fig, px + bw2 + gap, y, bw2, bh, 'Delete point', [.95 .85 .85], @cb_del);
y = y - bh - gap;
mkbtn(fig, px, y, bw2, bh, 'Undo', [.92 .92 .92], @cb_undo);
mkbtn(fig, px + bw2 + gap, y, bw2, bh, 'Clear all', [.92 .92 .92], @cb_clear);
y = y - bh - gap; mkbtn(fig, px, y, pw, bh, 'Show Curve', [.80 .88 .95], @cb_curve);
y = y - bh - gap; mkbtn(fig, px, y, pw, bh + 0.01, 'SAVE CURVE', [.35 .72 .35], @cb_save);
y = y - 0.035; lbl(fig, px, y, pw, 'POINTS', 9, [0 0 0]);
h_list = uicontrol(fig, 'Style', 'listbox', 'String', {}, 'Units', 'normalized', ...
    'Position', [px 0.02 pw y - 0.03], 'FontSize', 8, 'FontName', 'Consolas');
h_st = uicontrol(fig, 'Style', 'text', 'String', 'Ready.', 'Units', 'normalized', ...
    'Position', [0.01 0.005 0.76 0.035], 'FontSize', 10, 'FontWeight', 'bold', ...
    'BackgroundColor', [.9 .95 .9], 'HorizontalAlignment', 'center');

crv = []; s_arc = []; h_crv = [];

%% ---- callbacks ---------------------------------------------------------
    function cb_draw(~, ~)
        rotate3d(ax, 'off'); drawnow; pause(0.05);
        st('DRAWING: left-click = add point | right-click = finish | Z = undo', [1 .92 .8]);
        ht.String = 'DRAWING - right-click to finish'; ht.Color = [.8 0 0]; drawnow;
        on = true;
        while on && ishandle(fig)
            try w = waitforbuttonpress; catch, break; end
            if w == 1
                key = get(fig, 'CurrentCharacter');
                if ~isempty(key) && lower(key) == 'z'
                    if ~isempty(pts), pts(end,:) = []; redraw(); end
                else
                    on = false;
                end
            elseif strcmp(get(fig, 'SelectionType'), 'normal')
                pt = pick_point();
                if isempty(pt), st('Missed the skull - click on the surface.', [1 .85 .85]); continue; end
                pts = [pts; pt]; redraw();
                st(sprintf('Point %d added.', size(pts,1)), [.9 1 .9]);
            else
                on = false;
            end
        end
        if ishandle(fig)
            rotate3d(ax, 'on'); ht.String = sprintf('%d points.', size(pts,1)); ht.Color = [0 .3 0];
            st('Drawing finished. Press "Show Curve" or "SAVE CURVE".', [.9 .95 .9]);
        end
    end
    function cb_move(~, ~)
        if isempty(pts), return; end
        st('Click near the point to move ...', [.85 .85 1]); p1 = click_once(); if isempty(p1), return; end
        [~, i] = min(vecnorm(pts - p1, 2, 2));
        hh = plot3(ax, pts(i,1), pts(i,2), pts(i,3), 'yo', 'MarkerSize', 20, 'LineWidth', 3);
        st(sprintf('Point %d selected. Click the new location ...', i), [.85 .85 1]);
        p2 = click_once(); delete(hh); if isempty(p2), return; end
        pts(i,:) = p2; redraw();
    end
    function cb_del(~, ~)
        if isempty(pts), return; end
        st('Click near the point to delete ...', [1 .85 .85]); p = click_once(); if isempty(p), return; end
        [~, i] = min(vecnorm(pts - p, 2, 2)); pts(i,:) = []; redraw();
    end
    function cb_undo(~, ~),  if ~isempty(pts), pts(end,:) = []; redraw(); end, end
    function cb_clear(~, ~), pts = []; redraw(); end

    function ok = cb_curve(~, ~)
        ok = false;
        if size(pts, 1) < 2, st('Need at least 2 points.', [1 .85 .85]); return; end
        st('Fitting curve ...', [.85 .9 1]); drawnow;
        [crv, s_arc] = fit_curve(pts, V, F);
        delete(h_crv);
        h_crv = plot3(ax, crv(:,1), crv(:,2), crv(:,3), 'b-', 'LineWidth', 3);
        ht.String = sprintf('Curve length = %.1f mm', s_arc(end)); ht.Color = [0 .3 0];
        st(sprintf('Curve: %.1f mm long, %d points.', s_arc(end), size(crv,1)), [.85 .95 1]);
        ok = true;
    end

    function cb_save(~, ~)
        if ~cb_curve(), return; end
        outdir = fullfile(root, 'results', ['curve_' datestr(now, 'yyyymmdd_HHMMSS')]); %#ok<TNOW1,DATST>
        mkdir(outdir);

        % Fig 1: curve on skull
        f1 = figure('Name', 'Curve on skull', 'Color', 'w', 'Position', [60 60 1000 800]);
        patch('Faces', F, 'Vertices', V, 'FaceColor', [.92 .85 .75], 'EdgeColor', 'none', ...
            'FaceAlpha', .4, 'FaceLighting', 'gouraud', 'AmbientStrength', .5);
        hold on; axis equal; grid on;
        plot3(crv(:,1), crv(:,2), crv(:,3), 'r-', 'LineWidth', 3);
        plot3(pts(:,1), pts(:,2), pts(:,3), 'ko', 'MarkerFaceColor', 'y', 'MarkerSize', 7);
        plot3(pts(1,1), pts(1,2), pts(1,3), 'ms', 'MarkerSize', 14, 'MarkerFaceColor', 'm');
        text(pts(1,1), pts(1,2), pts(1,3)+4, ' Burr hole', 'Color', [.6 0 .6], 'FontWeight', 'bold');
        camlight('headlight'); camlight('right'); material dull;
        xlabel('X (mm)'); ylabel('Y (mm)'); zlabel('Z (mm)');
        title(sprintf('Curve on skull  (L = %.1f mm)', s_arc(end)));
        view(ax.View); rotate3d on;
        exportgraphics(f1, fullfile(outdir, 'fig_curve_on_skull.png'), 'Resolution', 150);
        savefig(f1, fullfile(outdir, 'fig_curve_on_skull.fig'));

        % Fig 2: curve only
        f2 = figure('Name', 'Curve only', 'Color', 'w', 'Position', [100 100 900 700]);
        plot3(crv(:,1), crv(:,2), crv(:,3), 'r-', 'LineWidth', 3); hold on; axis equal; grid on;
        plot3(pts(:,1), pts(:,2), pts(:,3), 'ko', 'MarkerFaceColor', 'y', 'MarkerSize', 7);
        plot3(pts(1,1), pts(1,2), pts(1,3), 'ms', 'MarkerSize', 14, 'MarkerFaceColor', 'm');
        text(pts(1,1), pts(1,2), pts(1,3)+2, ' Burr hole', 'Color', [.6 0 .6], 'FontWeight', 'bold');
        plot3(crv(end,1), crv(end,2), crv(end,3), 'rs', 'MarkerSize', 10, 'MarkerFaceColor', 'r');
        text(crv(end,1), crv(end,2), crv(end,3)+2, ' End', 'Color', 'r', 'FontWeight', 'bold');
        xlabel('X (mm)'); ylabel('Y (mm)'); zlabel('Z (mm)');
        title(sprintf('Extracted curve  (L = %.1f mm)', s_arc(end)));
        legend({'curve', 'clicked points', 'burr hole'}, 'Location', 'best');
        view(ax.View); rotate3d on;
        exportgraphics(f2, fullfile(outdir, 'fig_curve_only.png'), 'Resolution', 150);
        savefig(f2, fullfile(outdir, 'fig_curve_only.fig'));

        % data
        writetable(table(s_arc, crv(:,1), crv(:,2), crv(:,3), ...
            'VariableNames', {'s_mm', 'X_mm', 'Y_mm', 'Z_mm'}), fullfile(outdir, 'curve_3d.csv'));
        writematrix(pts, fullfile(outdir, 'clicked_points.csv'));
        curve = struct('clicked_points', pts, 'burr_hole', pts(1,:), 'curve_3d', crv, ...
            's_mm', s_arc, 'length_mm', s_arc(end), 'stl_file', stl_path); %#ok<NASGU>
        save(fullfile(outdir, 'curve.mat'), '-struct', 'curve');
        try exportapp(fig, fullfile(outdir, 'fig_drawing_window.png')); catch, end

        st(['Saved to ' outdir], [.85 1 .85]);
        fprintf('Saved curve (%.1f mm) to %s\n', s_arc(end), outdir);
    end

%% ---- helpers -----------------------------------------------------------
    function pt = pick_point()
        cp = get(ax, 'CurrentPoint'); rd = cp(2,:) - cp(1,:); rd = rd / norm(rd);
        pt = raycast(cp(1,:), rd, V, F);
    end
    function pt = click_once()
        rotate3d(ax, 'off'); drawnow; pause(0.05); pt = [];
        try
            w = waitforbuttonpress;
            if w == 0, pt = pick_point(); end
        catch
        end
        rotate3d(ax, 'on');
    end
    function redraw()
        delete(findobj(ax, 'Tag', 'pt')); delete(h_crv); h_crv = [];
        n = size(pts, 1); s = cell(n, 1);
        for i = 1:n
            p = pts(i,:);
            if i == 1
                plot3(ax, p(1), p(2), p(3), 'ms', 'MarkerSize', 14, 'MarkerFaceColor', 'm', 'LineWidth', 2, 'Tag', 'pt');
                text(ax, p(1), p(2), p(3)+3, ' BH', 'Color', [.6 0 .6], 'FontSize', 11, 'FontWeight', 'bold', 'Tag', 'pt');
                s{i} = sprintf('%2d (BH): [%7.1f %7.1f %7.1f]', i, p);
            else
                plot3(ax, p(1), p(2), p(3), 'ro', 'MarkerSize', 9, 'MarkerFaceColor', 'r', 'Tag', 'pt');
                text(ax, p(1), p(2), p(3)+2, sprintf(' %d', i), 'Color', 'r', 'FontSize', 10, 'FontWeight', 'bold', 'Tag', 'pt');
                plot3(ax, pts(i-1:i,1), pts(i-1:i,2), pts(i-1:i,3), 'r-', 'LineWidth', 2.5, 'Tag', 'pt');
                s{i} = sprintf('%2d     : [%7.1f %7.1f %7.1f]', i, p);
            end
        end
        set(h_list, 'String', s, 'Value', max(1, min(get(h_list, 'Value'), max(1, n))));
        drawnow;
    end
    function st(m, c), h_st.String = m; if nargin > 1, h_st.BackgroundColor = c; end, drawnow; end
end

%% ---- file-level helpers ---------------------------------------------------
function [crv, s] = fit_curve(pts, V, F)
% smooth curve through the clicked points, projected onto the mesh surface
keep = [true; vecnorm(diff(pts), 2, 2) > 0.1]; pts = pts(keep, :);
np = size(pts, 1);
dd = [0; cumsum(vecnorm(diff(pts), 2, 2))];
Ns = 400; td = linspace(0, dd(end), Ns)';
if np >= 4
    raw = [spline(dd, pts(:,1), td), spline(dd, pts(:,2), td), spline(dd, pts(:,3), td)];
elseif np == 3
    raw = [pchip(dd, pts(:,1), td), pchip(dd, pts(:,2), td), pchip(dd, pts(:,3), td)];
else
    raw = interp1(dd, pts, td, 'linear');
end
C = (V(F(:,1),:) + V(F(:,2),:) + V(F(:,3),:)) / 3;
crv = zeros(Ns, 3);
for i = 1:Ns, crv(i,:) = project_to_mesh(raw(i,:), V, F, C); end
win = 21; half = floor(win/2); out = crv;
for i = 1:Ns
    h = min([half, i-1, Ns-i]); out(i,:) = mean(crv(i-h:i+h, :), 1);
end
crv = out;
s = [0; cumsum(vecnorm(diff(crv), 2, 2))];
end

function pt = project_to_mesh(q, V, F, C)
[~, idx] = min(vecnorm(C - q, 2, 2));
va = V(F(idx,1),:); vb = V(F(idx,2),:); vc = V(F(idx,3),:);
nf = cross(vb - va, vc - va); nf = nf / norm(nf);
pt = q + dot(nf, va - q) * nf;
ab = vb - va; ac = vc - va; ap = pt - va;
d00 = dot(ab,ab); d01 = dot(ab,ac); d02 = dot(ab,ap); d11 = dot(ac,ac); d12 = dot(ac,ap);
iv = 1 / (d00*d11 - d01*d01 + 1e-30);
u = (d11*d02 - d01*d12)*iv; v = (d00*d12 - d01*d02)*iv;
if ~(u >= 0 && v >= 0 && u + v <= 1)
    cs = [seg_closest(pt, va, vb); seg_closest(pt, vb, vc); seg_closest(pt, vc, va)];
    [~, i] = min(vecnorm(cs - pt, 2, 2)); pt = cs(i,:);
end
end

function c = seg_closest(p, a, b)
ab = b - a; t = max(0, min(1, dot(p - a, ab) / (dot(ab, ab) + 1e-30))); c = a + t*ab;
end

function hit = raycast(ro, rd, V, F)
hit = []; EP = 1e-8;
v0 = V(F(:,1),:); v1 = V(F(:,2),:); v2 = V(F(:,3),:);
e1 = v1 - v0; e2 = v2 - v0;
RD = repmat(rd, size(e1,1), 1);
h = cross(RD, e2, 2);
a = dot(e1, h, 2); ok = abs(a) > EP; f = zeros(size(a)); f(ok) = 1 ./ a(ok);
s = ro - v0; u = f .* dot(s, h, 2); ok = ok & u >= 0 & u <= 1;
q = cross(s, e1, 2); v = f .* dot(RD, q, 2); ok = ok & v >= 0 & (u + v) <= 1;
t = f .* dot(e2, q, 2); ok = ok & t > EP;
if ~any(ok), return; end
t(~ok) = inf; tm = min(t); hit = ro + tm * rd;
end

function lbl(fig, x, y, w, str, sz, col)
uicontrol(fig, 'Style', 'text', 'String', str, 'Units', 'normalized', 'Position', [x y w 0.025], ...
    'FontSize', sz, 'FontWeight', 'bold', 'BackgroundColor', 'w', 'HorizontalAlignment', 'center', 'ForegroundColor', col);
end

function mkbtn(fig, x, y, w, h, str, col, cb)
uicontrol(fig, 'Style', 'pushbutton', 'String', str, 'Units', 'normalized', 'Position', [x y w h], ...
    'FontSize', 10, 'FontWeight', 'bold', 'BackgroundColor', col, 'Callback', cb);
end
