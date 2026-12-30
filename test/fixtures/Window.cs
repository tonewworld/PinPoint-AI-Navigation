namespace Studio;
public class Window {
    public void Open(Canvas canvas, House house) {
        canvas.Paint(1);
        house.Paint("red");
        canvas.Paint(2);
    }
}
